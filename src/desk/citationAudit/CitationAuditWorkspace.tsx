import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Copy, Download, ClipboardCheck, ShieldCheck, AlertTriangle, HelpCircle } from "lucide-react";
import { executeAgenticQuery, parseFileForAgent } from "../api/agenticApi";
import { AskPromptBox } from "../ask/AskPromptBox";
import CitationStylePicker from "../components/CitationStylePicker";
import type { PromptMode } from "../PromptBarActionMenu";
import type { AgentAttachmentItem } from "../dashboard/types";
import {
  formatAskScholarBibliography,
  formatAskScholarInText,
  type AskCitationStyleId,
  type WebsiteCitationItem,
} from "../scholarCitationEngine";
import { citationItemToCSL } from "../scholarCitationEngine";
import { exportCSLToBibTeX } from "../../citation_compliance/cslEngine";
import { showAppToast } from "../../components/ui/FeedbackSystem";

/**
 * Citation Audit & Auto-Cite — one purpose only: audit an existing report,
 * paper or draft: verify its in-text citations and references, flag incomplete
 * or unverified ones, and suggest authentic supporting citations for
 * unsupported claims, letting the author insert them cleanly. It never
 * rewrites the author's prose and never fabricates references. The AI is the
 * account's already-configured provider via the existing agentic API route;
 * guardrails live in the system prompt.
 */

interface AuditSource {
  id?: string;
  title: string;
  authors: string[];
  year?: string;
  venue?: string;
  doi?: string;
  url?: string;
  verified?: boolean;
}

type AuditStatus = "verified" | "incomplete" | "unverified";

interface AuditedCitation {
  citation: string;
  status: AuditStatus;
  note: string;
  sourceId?: string;
}

interface OrphanReference {
  reference: string;
  note: string;
}

interface MissingCitation {
  claim: string;
  note: string;
  sourceId?: string;
}

interface AuditResult {
  audit: AuditedCitation[];
  orphanReferences: OrphanReference[];
  missingCitations: MissingCitation[];
  sources: AuditSource[];
}

const CITATION_AUDIT_SYSTEM_PROMPT = `You are Citation Audit & Auto-Cite, a single-purpose citation auditing tool for Ask Scholar.

YOUR ONLY JOB: audit the provided draft's citations and suggest authentic supporting citations for unsupported claims. You do nothing else.

AUTHENTICITY RULES (absolute):
- Only suggest sources that really exist and are verifiable: real authors, real titles, real publication years, real venues, real DOIs/URLs.
- NEVER fabricate or guess any author, title, year, venue, DOI or URL. If you cannot confirm a bibliographic detail, mark the source "verified": false and say so in the note instead of guessing.
- Only mark a citation "verified" when you are confident the work exists and the metadata matches. If a year, author or venue looks wrong or mismatched, use "incomplete" and explain the discrepancy in the note. If you cannot confirm the work exists at all, use "unverified".

AUDIT RULES:
- Check every in-text citation and reference-list entry in the draft. Flag orphan in-text citations (no matching bibliography entry) and orphan bibliography entries (never cited in the text) under "orphanReferences".
- "missingCitations": sentences or claims that assert facts, findings or scholarly arguments without a citation. For each, recommend at most one authentic supporting source via "sourceId" and explain briefly in "note". Only recommend sources you are confident exist; otherwise omit "sourceId".
- Do not rewrite, rephrase, or correct the author's prose. Audit and suggest only.

OUTPUT RULES:
- Return STRICT JSON only, no prose, no markdown fences, in the shape:
{"audit":[{"citation":"...","status":"verified|incomplete|unverified","note":"...","sourceId":"s1"}],"orphanReferences":[{"reference":"...","note":"..."}],"missingCitations":[{"claim":"...","note":"...","sourceId":"s1"}],"sources":[{"id":"s1","title":"...","authors":["..."],"year":"YYYY","venue":"...","doi":"...","url":"...","verified":true}]}
- "sources": every source mentioned in the audit or suggested for missing citations, with stable "id" strings used by "sourceId".
- Quote "citation", "reference" and "claim" exactly as they appear in the draft so the author can locate them.
- "note": one concise sentence per item.

SCOPE RULES:
- If the input is not a draft, report, or paper (or has no citable content), or the request drifts into essay writing, general chat, or any other task, refuse briefly in JSON: {"error":"..."} and nothing else.`;

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((a): a is string => typeof a === "string" && a.trim().length > 0) : [];
}

function parseAuditResponse(raw: string): AuditResult {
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
  const container = parsed as {
    error?: unknown;
    audit?: unknown;
    orphanReferences?: unknown;
    missingCitations?: unknown;
    sources?: unknown;
  };
  if (typeof container.error === "string") throw new Error(container.error);
  const records = Array.isArray(container.sources)
    ? container.sources.filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
    : [];
  const sources: AuditSource[] = records
    .map((s, i) => ({
      id: typeof s.id === "string" && s.id.trim() ? s.id.trim() : `s${i + 1}`,
      title: typeof s.title === "string" ? s.title.trim() : "",
      authors: asStringArray(s.authors),
      year: typeof s.year === "string" || typeof s.year === "number" ? String(s.year) : undefined,
      venue: typeof s.venue === "string" && s.venue.trim() ? s.venue.trim() : undefined,
      doi: typeof s.doi === "string" && s.doi.trim() ? s.doi.trim() : undefined,
      url: typeof s.url === "string" && s.url.trim() ? s.url.trim() : undefined,
      verified: typeof s.verified === "boolean" ? s.verified : undefined,
    }))
    .filter((s) => s.title.length > 0);
  const audit = Array.isArray(container.audit)
    ? container.audit
        .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === "object")
        .map((a) => ({
          citation: typeof a.citation === "string" ? a.citation.trim() : "",
          status: a.status === "verified" || a.status === "incomplete" || a.status === "unverified" ? (a.status as AuditStatus) : "unverified",
          note: typeof a.note === "string" ? a.note.trim() : "",
          sourceId: typeof a.sourceId === "string" && a.sourceId.trim() ? a.sourceId.trim() : undefined,
        }))
        .filter((a) => a.citation.length > 0)
    : [];
  const orphanReferences = Array.isArray(container.orphanReferences)
    ? container.orphanReferences
        .filter((o): o is Record<string, unknown> => Boolean(o) && typeof o === "object")
        .map((o) => ({
          reference: typeof o.reference === "string" ? o.reference.trim() : "",
          note: typeof o.note === "string" ? o.note.trim() : "",
        }))
        .filter((o) => o.reference.length > 0)
    : [];
  const missingCitations = Array.isArray(container.missingCitations)
    ? container.missingCitations
        .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === "object")
        .map((m) => ({
          claim: typeof m.claim === "string" ? m.claim.trim() : "",
          note: typeof m.note === "string" ? m.note.trim() : "",
          sourceId: typeof m.sourceId === "string" && m.sourceId.trim() ? m.sourceId.trim() : undefined,
        }))
        .filter((m) => m.claim.length > 0)
    : [];
  if (audit.length === 0 && orphanReferences.length === 0 && missingCitations.length === 0) throw new Error("empty");
  return { audit, orphanReferences, missingCitations, sources };
}

function sourceToCitationItem(src: AuditSource): WebsiteCitationItem {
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

const STATUS_STYLES: Record<AuditStatus, { label: string; className: string; Icon: typeof ShieldCheck }> = {
  verified: {
    label: "Verified",
    className: "bg-emerald-50/90 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300/90",
    Icon: ShieldCheck,
  },
  incomplete: {
    label: "Incomplete / mismatched",
    className: "bg-amber-50/90 text-amber-600 dark:bg-amber-500/10 dark:text-amber-300/90",
    Icon: AlertTriangle,
  },
  unverified: {
    label: "Unverified",
    className: "bg-red-50/90 text-red-600 dark:bg-red-500/10 dark:text-red-300/90",
    Icon: HelpCircle,
  },
};

export default function CitationAuditWorkspace() {
  const navigate = useNavigate();
  const [value, setValue] = useState("");
  const [mode, setMode] = useState<PromptMode>("auto");
  const [attachments, setAttachments] = useState<AgentAttachmentItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [style, setStyle] = useState<AskCitationStyleId>("apa");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AuditResult | null>(null);
  const [appliedDraft, setAppliedDraft] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const sourceById = new Map((result?.sources ?? []).map((s) => [s.id ?? "", s]));
  const citationItems = (result?.sources ?? []).map(sourceToCitationItem);
  const perSourceCitations = citationItems.map((item) => {
    const entries = formatAskScholarBibliography([item], style);
    return entries.length > 0 ? entries[0].formattedText : "";
  });

  const inTextFor = useCallback(
    (sourceId: string | undefined): string => {
      if (!sourceId) return "";
      const index = (result?.sources ?? []).findIndex((s) => (s.id ?? "") === sourceId);
      if (index === -1) return "";
      return formatAskScholarInText(citationItems[index], index, style, citationItems);
    },
    [result, citationItems, style]
  );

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

  const draftText = useCallback((): string => {
    const attached = attachments.map((a) => a.fileData?.text).filter((t): t is string => Boolean(t)).join("\n\n");
    return (value.trim() + (attached ? `\n\n${attached}` : "")).trim();
  }, [value, attachments]);

  const handleRun = useCallback(async () => {
    const draft = draftText();
    if (!draft || loading) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    setResult(null);
    setAppliedDraft(null);
    try {
      const response = await executeAgenticQuery({
        prompt: `Audit the citations of the following draft and suggest authentic citations for unsupported claims.\n\n--- DRAFT START ---\n${draft}\n--- DRAFT END ---`,
        systemPrompt: CITATION_AUDIT_SYSTEM_PROMPT,
        mode: "normal",
        citationStyle: style,
        signal: controller.signal,
      });
      const parsed = parseAuditResponse(response.text || "");
      setResult(parsed);
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : "";
      if (message === "empty") {
        setError("The AI could not audit this draft. Make sure the draft contains citations or factual claims to audit.");
      } else {
        setError(message || "Could not audit the draft. Please try again.");
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        abortRef.current = null;
      }
    }
  }, [draftText, style, loading]);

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

  const handleApplyCitation = useCallback(
    (claim: string, sourceId: string | undefined) => {
      const inText = inTextFor(sourceId);
      if (!inText) {
        showAppToast("No verified source is attached to this suggestion.", "warning", 2500);
        return;
      }
      const draft = appliedDraft ?? draftText();
      const idx = draft.indexOf(claim);
      if (idx === -1) {
        showAppToast("Could not find that claim in the draft.", "warning", 2500);
        return;
      }
      const sentenceEnd = (() => {
        const rel = draft.slice(idx).search(/[.!?](\s|$)/);
        return rel === -1 ? claim.length : rel + 1;
      })();
      const insertAt = idx + sentenceEnd;
      const next = `${draft.slice(0, insertAt)} ${inText}${draft.slice(insertAt)}`;
      setAppliedDraft(next);
      showAppToast("Citation inserted into the draft.", "success", 2000);
    },
    [appliedDraft, draftText, inTextFor]
  );

  const handleDownloadDraft = useCallback(() => {
    const draft = appliedDraft;
    if (!draft) return;
    const blob = new Blob([draft], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "draft-with-citations.txt";
    a.click();
    URL.revokeObjectURL(url);
  }, [appliedDraft]);

  const handleExportBibTeX = useCallback(() => {
    const cslItems = citationItems.map((item, i) => citationItemToCSL(item, i)).filter((c): c is NonNullable<typeof c> => Boolean(c));
    if (cslItems.length === 0) return;
    void handleCopy(exportCSLToBibTeX(cslItems), "BibTeX");
  }, [citationItems, handleCopy]);

  const bibliography = citationItems
    .map((item, i) => `${i + 1}. ${perSourceCitations[i] || item.title}`)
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
            <h1 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Citation Audit & Auto-Cite</h1>
            <p className="hidden text-[11px] text-neutral-500 dark:text-neutral-400 sm:block">Verify citations · Flag problems · Insert authentic sources</p>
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
            placeholder="Paste a report, paper, or draft — or attach the file — to audit its citations and auto-cite unsupported claims."
            ariaLabel="Draft to audit"
            sendLabel="Audit citations"
            inputId="citation-audit-input"
            minRows={4}
            maxHeightPx={320}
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
          <div className="mt-4 flex flex-col gap-3" aria-label="Auditing citations">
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
            {result.audit.length > 0 && (
              <section className="mt-6" aria-label="Citation verification audit">
                <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                  <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                  Citation audit ({result.audit.length})
                </h2>
                <ol className="mt-3 flex flex-col gap-3">
                  {result.audit.map((a, i) => {
                    const meta = STATUS_STYLES[a.status];
                    return (
                      <li
                        key={`${a.citation}-${i}`}
                        className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 text-sm font-medium leading-snug text-neutral-900 dark:text-neutral-100">{a.citation}</p>
                          <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${meta.className}`}>
                            <meta.Icon className="h-3 w-3" aria-hidden="true" />
                            {meta.label}
                          </span>
                        </div>
                        {a.note && <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{a.note}</p>}
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}

            {result.orphanReferences.length > 0 && (
              <section className="mt-6" aria-label="Orphan references">
                <h2 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                  Orphan references ({result.orphanReferences.length})
                </h2>
                <ol className="mt-3 flex flex-col gap-3">
                  {result.orphanReferences.map((o, i) => (
                    <li
                      key={`${o.reference}-${i}`}
                      className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750"
                    >
                      <p className="text-sm font-medium leading-snug text-neutral-900 dark:text-neutral-100">{o.reference}</p>
                      {o.note && <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{o.note}</p>}
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {result.missingCitations.length > 0 && (
              <section className="mt-6" aria-label="Missing citation suggestions">
                <h2 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                  Unsupported claims ({result.missingCitations.length})
                </h2>
                <ol className="mt-3 flex flex-col gap-3">
                  {result.missingCitations.map((m, i) => {
                    const src = m.sourceId ? sourceById.get(m.sourceId) : undefined;
                    const citation = m.sourceId ? inTextFor(m.sourceId) : "";
                    return (
                      <li
                        key={`${m.claim}-${i}`}
                        className="rounded-2xl border border-neutral-200/90 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/10 dark:bg-ink-750"
                      >
                        <p className="text-sm leading-snug text-neutral-900 dark:text-neutral-100">“{m.claim}”</p>
                        {m.note && <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{m.note}</p>}
                        {src && (
                          <div className="mt-3 rounded-xl bg-neutral-50 px-3.5 py-3 dark:bg-white/5">
                            <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">
                              {[src.authors.join(", "), src.year, src.title].filter(Boolean).join(" · ")}
                              {src.verified === false ? " · unverified metadata" : ""}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-3">
                              <button
                                type="button"
                                onClick={() => handleApplyCitation(m.claim, m.sourceId)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-500 transition-colors hover:text-neutral-900 cursor-pointer dark:text-neutral-400 dark:hover:text-white"
                              >
                                <ClipboardCheck className="h-3 w-3" aria-hidden="true" />
                                <span>Apply citation to draft</span>
                              </button>
                              {citation && (
                                <button
                                  type="button"
                                  onClick={() => void handleCopy(citation, "In-text citation")}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-500 transition-colors hover:text-neutral-900 cursor-pointer dark:text-neutral-400 dark:hover:text-white"
                                >
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                  <span>Copy in-text citation</span>
                                </button>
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

            {appliedDraft !== null && (
              <section className="mt-6" aria-label="Updated draft">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Draft with inserted citations</h2>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(appliedDraft, "Draft")}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 cursor-pointer dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy draft</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadDraft}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 cursor-pointer dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>
                <pre className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-2xl border border-neutral-200/90 bg-white p-5 text-xs leading-relaxed text-neutral-700 shadow-[0_1px_3px_rgba(0,0,0,0.04)] scholar-scrollbar dark:border-white/10 dark:bg-ink-750 dark:text-neutral-300">
                  {appliedDraft}
                </pre>
              </section>
            )}

            {citationItems.length > 0 && (
              <section className="mt-6" aria-label="Verified and added citations">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
                    Verified & added references ({citationItems.length})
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
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold leading-snug text-neutral-900 dark:text-neutral-100">{src.title}</h3>
                          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                            {[src.authors.length > 0 ? src.authors.join(", ") : null, src.year, src.venue].filter(Boolean).join(" · ")}
                          </p>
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
            Paste a draft above (or attach a file) to verify its citations and get authentic citations for unsupported claims.
          </div>
        )}
      </main>
    </div>
  );
}
