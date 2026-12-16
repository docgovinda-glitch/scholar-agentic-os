import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Copy, Loader2, Search, BookOpen } from "lucide-react";
import { executeAgenticQuery } from "../api/agenticApi";
import {
  ASK_SCHOLAR_CITATION_STYLES,
  formatAskScholarBibliography,
  type AskCitationStyleId,
  type WebsiteCitationItem,
} from "../scholarCitationEngine";
import { showAppToast } from "../../components/ui/FeedbackSystem";

/**
 * Sources Finder — one purpose only: given a title or research topic, produce
 * a structured reading list of authentic, verifiable sources, each with a
 * properly formatted citation (via the existing citation engine) and exactly
 * one concise paragraph on what the source covers and why it matters for the
 * title. The AI is the account's already-configured provider, called through
 * the existing agentic API route; the guardrails below live in the system
 * prompt so the model never invents metadata and never drifts into essay
 * writing or chat.
 */

interface FoundSource {
  title: string;
  authors: string[];
  year?: string;
  venue?: string;
  doi?: string;
  url?: string;
  summary: string;
}

const SOURCES_FINDER_SYSTEM_PROMPT = `You are Sources Finder, a single-purpose academic reading-list builder for Ask Scholar.

YOUR ONLY JOB: given a paper title or research topic, return authentic sources to read. You do nothing else.

AUTHENTICITY RULES (absolute):
- Only include sources that really exist and are verifiable: real authors, real titles, real publication years, real venues, real DOIs/URLs.
- NEVER fabricate or guess any author, title, year, venue, DOI or URL. If you are not certain of a field, omit it.
- Prefer peer-reviewed and scholarly sources; include authoritative institutional or official sources when they are the best fit.
- Do not include retracted papers. Do not pad the list: fewer verified sources are better than invented ones.

OUTPUT RULES:
- Return STRICT JSON only, no prose, no markdown fences, in the shape:
{"sources":[{"title":"...","authors":["..."],"year":"YYYY","venue":"...","doi":"...","url":"...","summary":"..."}]}
- "authors": list of author names as published; omit if unknown.
- "year", "venue", "doi", "url": omit each field when unverified. Never invent them.
- "summary": EXACTLY ONE concise paragraph (2-4 sentences) on what the source covers and its relevance to the given title. One paragraph per source, never more.
- 3 to 8 sources, ordered by relevance to the title.

SCOPE RULES:
- If the input is not a title or research topic, or the request drifts into essay writing, general chat, or any other task, refuse briefly in JSON: {"error":"..."} and nothing else.
- Never write essays, outlines, or answers to the topic itself.`;

function parseSourcesResponse(raw: string): FoundSource[] {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return [];
  }
  const container = parsed as { sources?: unknown; error?: unknown };
  if (typeof container.error === "string") {
    throw new Error(container.error);
  }
  if (!Array.isArray(container.sources)) return [];
  return container.sources
    .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
    .map((s) => ({
      title: typeof s.title === "string" ? s.title.trim() : "",
      authors: Array.isArray(s.authors)
        ? s.authors.filter((a): a is string => typeof a === "string" && a.trim().length > 0)
        : [],
      year: typeof s.year === "string" || typeof s.year === "number" ? String(s.year) : undefined,
      venue: typeof s.venue === "string" && s.venue.trim() ? s.venue.trim() : undefined,
      doi: typeof s.doi === "string" && s.doi.trim() ? s.doi.trim() : undefined,
      url: typeof s.url === "string" && s.url.trim() ? s.url.trim() : undefined,
      summary: typeof s.summary === "string" ? s.summary.trim() : "",
    }))
    .filter((s) => s.title.length > 0 && s.summary.length > 0);
}

function sourceToCitationItem(src: FoundSource): WebsiteCitationItem {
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

export default function SourcesFinderWorkspace() {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [style, setStyle] = useState<AskCitationStyleId>("apa");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<FoundSource[] | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const formattedCitations = (sources ?? []).map((src) => {
    const entries = formatAskScholarBibliography([sourceToCitationItem(src)], style);
    return entries.length > 0 ? entries[0].formattedText : "";
  });

  const handleGenerate = useCallback(async () => {
    const query = title.trim();
    if (!query || loading) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const response = await executeAgenticQuery({
        prompt: `Title / research topic: ${query}`,
        systemPrompt: SOURCES_FINDER_SYSTEM_PROMPT,
        mode: "normal",
        citationStyle: style,
        signal: controller.signal,
      });
      const found = parseSourcesResponse(response.text || "");
      if (found.length === 0) {
        setError("The AI could not return verifiable sources for this title. Try rephrasing it, or add more detail (field, method, or keywords).");
      }
      setSources(found);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not find sources. Please try again.");
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        abortRef.current = null;
      }
    }
  }, [title, style, loading]);

  const handleCopy = useCallback(async (text: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showAppToast(`${label} copied to clipboard.`, "success", 2000);
    } catch {
      showAppToast("Could not copy to clipboard.", "warning", 2500);
    }
  }, []);

  const readingList = (sources ?? [])
    .map((src, i) => {
      const citation = formattedCitations[i];
      return citation ? `${i + 1}. ${citation}` : `${i + 1}. ${src.title}`;
    })
    .join("\n\n");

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
            <h1 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Sources Finder</h1>
            <p className="hidden text-[11px] text-neutral-500 dark:text-neutral-400 sm:block">Authentic sources, formatted citations, one-paragraph summaries</p>
          </div>
          <span className="w-11" aria-hidden="true" />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-16 pt-6">
        <div className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750">
          <label htmlFor="sources-finder-title" className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
            Paper title or research topic
          </label>
          <input
            id="sources-finder-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void handleGenerate();
              }
            }}
            placeholder="e.g. Transformer architectures for low-resource machine translation"
            className="mt-2 w-full rounded-xl border border-neutral-200 bg-white px-3.5 py-2.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-2 focus:outline-offset-1 focus:outline-[color:var(--research)] dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100 dark:placeholder:text-neutral-500"
          />
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label htmlFor="sources-finder-style" className="text-xs text-neutral-500 dark:text-neutral-400">
              Citation style
              <select
                id="sources-finder-style"
                value={style}
                onChange={(e) => setStyle(e.target.value as AskCitationStyleId)}
                className="ml-2 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 cursor-pointer dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100"
              >
                {ASK_SCHOLAR_CITATION_STYLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={loading || !title.trim()}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-neutral-900 px-6 py-2.5 text-xs font-semibold text-white transition-transform hover:bg-neutral-800 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200"
            >
              {loading ? (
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
          <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {error}
          </p>
        )}

        {loading && (
          <div className="mt-4 flex flex-col gap-3" aria-label="Searching for sources">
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

        {!loading && sources !== null && sources.length === 0 && !error && (
          <div className="mt-6 rounded-2xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500 dark:border-white/10 dark:bg-ink-750 dark:text-neutral-400">
            No sources found for this title yet. Enter a paper title or research topic above.
          </div>
        )}

        {!loading && sources !== null && sources.length > 0 && (
          <section className="mt-6" aria-label="Reading list">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                Reading list ({sources.length})
              </h2>
              <button
                type="button"
                onClick={() => void handleCopy(readingList, "Reading list")}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 cursor-pointer dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy list</span>
              </button>
            </div>
            <ol className="mt-3 flex flex-col gap-3">
              {sources.map((src, i) => {
                const citation = formattedCitations[i];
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
                      <BookOpen className="h-4 w-4 shrink-0 text-neutral-400 dark:text-neutral-500" aria-hidden="true" />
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
                          {src.url && !src.doi && (
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="truncate text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                            >
                              {src.url}
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                    <p className="mt-3 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{src.summary}</p>
                  </li>
                );
              })}
            </ol>
          </section>
        )}
      </main>
    </div>
  );
}
