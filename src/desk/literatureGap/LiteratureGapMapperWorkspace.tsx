import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Copy, Map as MapIcon, BookOpen, Lightbulb } from "lucide-react";
import { executeAgenticQuery, parseFileForAgent } from "../api/agenticApi";
import { AskPromptBox } from "../ask/AskPromptBox";
import CitationStylePicker from "../components/CitationStylePicker";
import type { PromptMode } from "../PromptBarActionMenu";
import type { AgentAttachmentItem } from "../dashboard/types";
import {
  formatAskScholarBibliography,
  type AskCitationStyleId,
  type WebsiteCitationItem,
} from "../scholarCitationEngine";
import { citationItemToCSL } from "../scholarCitationEngine";
import { exportCSLToBibTeX } from "../../citation_compliance/cslEngine";
import { showAppToast } from "../../components/ui/FeedbackSystem";

/**
 * Literature & Gap Mapper — one purpose only: given a research title, topic or
 * question, synthesize the existing scholarly literature (themes, methods,
 * findings) and identify concrete, categorized research gaps, every claim tied
 * to real cited sources rendered through the existing citation engine. The AI
 * is the account's already-configured provider, called through the existing
 * agentic API route; guardrails live in the system prompt.
 */

interface CitedSource {
  id?: string;
  title: string;
  authors: string[];
  year?: string;
  venue?: string;
  doi?: string;
  url?: string;
}

interface LiteratureTheme {
  theme: string;
  consensus: string;
  methods: string;
  findings: string;
  sourceIds: string[];
}

interface ResearchGap {
  category: string;
  gap: string;
  rationale: string;
  sourceIds: string[];
}

interface GapMapperResult {
  themes: LiteratureTheme[];
  gaps: ResearchGap[];
  sources: CitedSource[];
}

const GAP_MAPPER_SYSTEM_PROMPT = `You are Literature & Gap Mapper, a single-purpose literature synthesis and gap analysis tool for Ask Scholar.

YOUR ONLY JOB: given a research title, topic or question, synthesize the existing scholarly literature and identify concrete research gaps. You do nothing else.

AUTHENTICITY RULES (absolute):
- Every source you cite must really exist and be verifiable: real authors, real titles, real publication years, real venues, real DOIs/URLs.
- NEVER fabricate or guess any author, title, year, venue, DOI or URL. If you are not certain of a field, omit it or mark it unverified in the note.
- Only cite scholarly or authoritative sources you are confident exist. Fewer verified sources are better than invented ones.

OUTPUT RULES:
- Return STRICT JSON only, no prose, no markdown fences, in the shape:
{"themes":[{"theme":"...","consensus":"...","methods":"...","findings":"...","sourceIds":["s1"]}],"gaps":[{"category":"...","gap":"...","rationale":"...","sourceIds":["s1"]}],"sources":[{"id":"s1","title":"...","authors":["..."],"year":"YYYY","venue":"...","doi":"...","url":"..."}]}
- "themes": 2-5 major themes. "consensus": current consensus on the theme. "methods": key methods used. "findings": major findings.
- "gaps": 2-5 actionable gaps. "category": one of "Understudied contexts", "Methodological limits", "Conflicting findings", "Dataset & evaluation blind spots", or "Other". "rationale": why the gap matters.
- "sources": every source referenced by themes or gaps, with stable "id" strings used in "sourceIds". Omit unverified fields rather than guessing.
- Do not include more than 12 sources.

SCOPE RULES:
- If the input is not a research title/topic/question, or the request drifts into essay writing, general chat, or any other task, refuse briefly in JSON: {"error":"..."} and nothing else.
- Never write essays, papers, or answers to the research question itself.`;

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((a): a is string => typeof a === "string" && a.trim().length > 0) : [];
}

function parseGapMapperResponse(raw: string): GapMapperResult {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) throw new Error("empty");
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    throw new Error("empty");
  }
  const container = parsed as { error?: unknown; themes?: unknown; gaps?: unknown; sources?: unknown };
  if (typeof container.error === "string") throw new Error(container.error);
  const sourceRecords = Array.isArray(container.sources)
    ? container.sources.filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
    : [];
  const sources: CitedSource[] = sourceRecords
    .map((s, i) => ({
      id: typeof s.id === "string" && s.id.trim() ? s.id.trim() : `s${i + 1}`,
      title: typeof s.title === "string" ? s.title.trim() : "",
      authors: asStringArray(s.authors),
      year: typeof s.year === "string" || typeof s.year === "number" ? String(s.year) : undefined,
      venue: typeof s.venue === "string" && s.venue.trim() ? s.venue.trim() : undefined,
      doi: typeof s.doi === "string" && s.doi.trim() ? s.doi.trim() : undefined,
      url: typeof s.url === "string" && s.url.trim() ? s.url.trim() : undefined,
    }))
    .filter((s) => s.title.length > 0);
  const themes = Array.isArray(container.themes)
    ? container.themes
        .filter((t): t is Record<string, unknown> => Boolean(t) && typeof t === "object")
        .map((t) => ({
          theme: typeof t.theme === "string" ? t.theme.trim() : "",
          consensus: typeof t.consensus === "string" ? t.consensus.trim() : "",
          methods: typeof t.methods === "string" ? t.methods.trim() : "",
          findings: typeof t.findings === "string" ? t.findings.trim() : "",
          sourceIds: asStringArray(t.sourceIds),
        }))
        .filter((t) => t.theme.length > 0)
    : [];
  const gaps = Array.isArray(container.gaps)
    ? container.gaps
        .filter((g): g is Record<string, unknown> => Boolean(g) && typeof g === "object")
        .map((g) => ({
          category: typeof g.category === "string" && g.category.trim() ? g.category.trim() : "Other",
          gap: typeof g.gap === "string" ? g.gap.trim() : "",
          rationale: typeof g.rationale === "string" ? g.rationale.trim() : "",
          sourceIds: asStringArray(g.sourceIds),
        }))
        .filter((g) => g.gap.length > 0)
    : [];
  if (themes.length === 0 && gaps.length === 0) throw new Error("empty");
  return { themes, gaps, sources: pickAllSources(sources, themes, gaps) };
}

function pickAllSources(all: CitedSource[], themes: LiteratureTheme[], gaps: ResearchGap[]): CitedSource[] {
  const used = new Set<string>();
  themes.forEach((t) => t.sourceIds.forEach((id) => used.add(id)));
  gaps.forEach((g) => g.sourceIds.forEach((id) => used.add(id)));
  return all.filter((s) => used.has(s.id ?? ""));
}

function sourceToCitationItem(src: CitedSource): WebsiteCitationItem {
  return {
    title: src.title,
    authors: src.authors,
    author: src.authors[0],
    year: src.year,
    venue: src.venue,
    journal: src.venue,
    doi: src.doi,
    url: src.url,
    sourceType: "scholarly",
  };
}

export default function LiteratureGapMapperWorkspace() {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const [mode, setMode] = useState<PromptMode>("auto");
  const [attachments, setAttachments] = useState<AgentAttachmentItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [style, setStyle] = useState<AskCitationStyleId>("apa");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GapMapperResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const citationItems = (result?.sources ?? []).map(sourceToCitationItem);
  const perSourceCitations = citationItems.map((item) => {
    const entries = formatAskScholarBibliography([item], style);
    return entries.length > 0 ? entries[0].formattedText : "";
  });
  const bibliography = citationItems
    .map((item) => {
      const entries = formatAskScholarBibliography([item], style);
      return entries.length > 0 ? entries[0].formattedText : item.title;
    })
    .map((text, i) => `${i + 1}. ${text}`)
    .join("\n\n");

  const sourceById = new Map((result?.sources ?? []).map((s) => [s.id ?? "", s]));

  const handleAttachFiles = useCallback(async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setIsUploading(true);
    try {
      const parsed = await Promise.all(list.map(async (file) => {
        const { fileData } = await parseFileForAgent(file);
        return { id: crypto.randomUUID(), name: file.name, size: file.size, fileData };
      }));
      setAttachments((prev) => [...prev, ...parsed]);
    } catch (err) {
      showAppToast(err instanceof Error ? err.message : "Could not read the attached file.", "warning", 3000);
    } finally {
      setIsUploading(false);
    }
  }, []);

  const handleRun = useCallback(async () => {
    const query = value.trim();
    if (!query || loading) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const response = await executeAgenticQuery({
        prompt: query,
        systemPrompt: GAP_MAPPER_SYSTEM_PROMPT,
        mode: "normal",
        citationStyle: style,
        files: attachments.map((a) => a.fileData).filter((f): f is { name: string; text: string; type: string } => Boolean(f)),
        signal: controller.signal,
      });
      const parsed = parseGapMapperResponse(response.text || "");
      setResult(parsed);
      if (parsed.themes.length === 0 && parsed.gaps.length === 0) {
        setError("The AI could not map the literature for this topic. Try rephrasing it, or add more detail (field, method, or keywords).");
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : "";
      if (message === "empty") {
        setError("The AI could not map the literature for this topic. Try rephrasing it, or add more detail (field, method, or keywords).");
        setResult(null);
      } else {
        setError(message || "Could not map the literature. Please try again.");
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        abortRef.current = null;
      }
    }
  }, [value, style, loading, attachments]);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    setLoading(false);
  }, []);

  const handleCopy = useCallback(async (text: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showAppToast(`${label} copied to clipboard.`, "success", 2000);
    } catch {
      showAppToast("Could not copy to clipboard.", "warning", 2500);
    }
  }, []);

  const handleExportBibTeX = useCallback(() => {
    const cslItems = citationItems.map((item, i) => citationItemToCSL(item, i)).filter((c): c is NonNullable<typeof c> => Boolean(c));
    if (cslItems.length === 0) return;
    void handleCopy(exportCSLToBibTeX(cslItems), "BibTeX");
  }, [citationItems, handleCopy]);

  const themeSources = (t: LiteratureTheme): CitedSource[] =>
    t.sourceIds.map((id) => sourceById.get(id)).filter((s): s is CitedSource => Boolean(s));
  const gapSources = (g: ResearchGap): CitedSource[] =>
    g.sourceIds.map((id) => sourceById.get(id)).filter((s): s is CitedSource => Boolean(s));

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-ink-850">
      <header className="sticky top-0 z-10 border-b border-neutral-200 dark:border-white/10 bg-white/95 dark:bg-ink-750/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => navigate("/projects")}
            aria-label="Back to projects"
            className="inline-flex min-h-11 min-w-11 sm:min-h-9 sm:min-w-9 items-center justify-center gap-2 rounded-full px-2 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 cursor-pointer dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Back to projects</span>
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Literature & Gap Mapper</h1>
            <p className="hidden text-[11px] text-neutral-500 dark:text-neutral-400 sm:block">Thematic synthesis · Categorized research gaps · Cited sources only</p>
          </div>
          <span className="w-11" aria-hidden="true" />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-16 pt-6">
        <div className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750">
          <AskPromptBox
            value={value}
            onValueChange={setValue}
            onSend={() => void handleRun()}
            attachments={attachments}
            onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
            onAttachFiles={(files) => void handleAttachFiles(files)}
            isUploading={isUploading}
            mode={mode}
            onModeChange={setMode}
            isThinking={loading}
            onStop={handleStop}
            placeholder="Enter a research title, topic, or research question — e.g. How well do LLM-generated citations hold up in legal research?"
            ariaLabel="Research title, topic, or question"
            sendLabel="Map literature"
            inputId="literature-gap-mapper-input"
            minRows={2}
          >
            <CitationStylePicker value={style} onChange={(next) => setStyle(next as AskCitationStyleId)} />
          </AskPromptBox>
        </div>

        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
        )}

        {loading && (
          <div className="mt-4 flex flex-col gap-3" aria-label="Mapping the literature">
            {[0, 1, 2].map((i) => (
              <div key={i} className="animate-pulse rounded-2xl border border-neutral-200/80 bg-white p-5 dark:border-white/10 dark:bg-ink-750">
                <div className="h-4 w-2/3 rounded bg-neutral-200 dark:bg-white/10" />
                <div className="mt-3 h-3 w-1/3 rounded bg-neutral-200 dark:bg-white/10" />
                <div className="mt-4 h-3 w-full rounded bg-neutral-100 dark:bg-white/5" />
                <div className="mt-2 h-3 w-5/6 rounded bg-neutral-100 dark:bg-white/5" />
              </div>
            ))}
          </div>
        )}

        {!loading && result && (
          <>
            {result.themes.length > 0 && (
              <section className="mt-6" aria-label="Literature synthesis">
                <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  Literature synthesis ({result.themes.length} themes)
                </h2>
                <div className="mt-3 flex flex-col gap-3">
                  {result.themes.map((t, i) => (
                    <article
                      key={`${t.theme}-${i}`}
                      className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750"
                    >
                      <h3 className="text-sm font-semibold leading-snug text-neutral-900 dark:text-neutral-100">{t.theme}</h3>
                      <dl className="mt-2 space-y-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
                        {t.consensus && (
                          <div>
                            <dt className="font-medium text-neutral-700 dark:text-neutral-200">Current consensus</dt>
                            <dd>{t.consensus}</dd>
                          </div>
                        )}
                        {t.methods && (
                          <div>
                            <dt className="font-medium text-neutral-700 dark:text-neutral-200">Key methods</dt>
                            <dd>{t.methods}</dd>
                          </div>
                        )}
                        {t.findings && (
                          <div>
                            <dt className="font-medium text-neutral-700 dark:text-neutral-200">Major findings</dt>
                            <dd>{t.findings}</dd>
                          </div>
                        )}
                      </dl>
                      {themeSources(t).length > 0 && (
                        <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">Sources: {themeSources(t).map((s) => s.title).join(" · ")}</p>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            )}

            {result.gaps.length > 0 && (
              <section className="mt-6" aria-label="Research gaps">
                <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                  <Lightbulb className="h-4 w-4" aria-hidden="true" />
                  Research gaps ({result.gaps.length})
                </h2>
                <div className="mt-3 flex flex-col gap-3">
                  {result.gaps.map((g, i) => (
                    <article
                      key={`${g.gap}-${i}`}
                      className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750"
                    >
                      <span className="inline-flex items-center rounded-full bg-violet-50/90 px-2.5 py-1 text-[11px] font-medium text-violet-600 dark:bg-violet-500/10 dark:text-violet-300/90">
                        {g.category}
                      </span>
                      <h3 className="mt-2 text-sm font-semibold leading-snug text-neutral-900 dark:text-neutral-100">{g.gap}</h3>
                      {g.rationale && <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{g.rationale}</p>}
                      {gapSources(g).length > 0 && (
                        <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">Sources: {gapSources(g).map((s) => s.title).join(" · ")}</p>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            )}

            {citationItems.length > 0 && (
              <section className="mt-6" aria-label="Referenced sources">
                <div className="flex items-center justify-between">
                  <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                    <MapIcon className="h-4 w-4" aria-hidden="true" />
                    Referenced sources ({citationItems.length})
                  </h2>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(bibliography, "Reference list")}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 cursor-pointer dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy list</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportBibTeX}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 cursor-pointer dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>BibTeX</span>
                    </button>
                  </div>
                </div>
                <ol className="mt-3 flex flex-col gap-3">
                  {result?.sources.map((src, i) => {
                    const citation = perSourceCitations[i] || "";
                    return (
                      <li
                        key={`${src.title}-${i}`}
                        className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold leading-snug text-neutral-900 dark:text-neutral-100">{src.title}</h3>
                            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                              {[src.authors.length > 0 ? src.authors.join(", ") : null, src.year, src.venue].filter(Boolean).join(" · ")}
                            </p>
                          </div>
                        </div>
                        {citation && (
                          <div className="mt-3 rounded-xl bg-neutral-50 px-3.5 py-3 dark:bg-white/5">
                            <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">{citation}</p>
                            <div className="mt-2 flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => void handleCopy(citation, "Citation")}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-500 transition-colors hover:text-neutral-900 cursor-pointer dark:text-neutral-400 dark:hover:text-white"
                              >
                                <Copy className="h-3 w-3" aria-hidden="true" />
                                <span>Copy citation</span>
                              </button>
                              {src.doi && (
                                <a
                                  href={`https://doi.org/${src.doi}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                                >
                                  DOI: {src.doi}
                                </a>
                              )}
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}
          </>
        )}

        {!loading && !result && !error && (
          <div className="mt-6 rounded-2xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500 dark:border-white/10 dark:bg-ink-750 dark:text-neutral-400">
            Enter a research title, topic, or question above to map the literature and surface research gaps.
          </div>
        )}
      </main>
    </div>
  );
}
