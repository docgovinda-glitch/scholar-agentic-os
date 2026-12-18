import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, CheckCircle2, ChevronDown, Copy, Download, FileWarning, Loader2, ShieldCheck, XCircle } from "lucide-react";
import { SharedFileDropzone, reportParsedFiles } from "../../components/shared/SharedFileDropzone.tsx";
import { showAppToast } from "../../components/ui/FeedbackSystem.tsx";
import { auditCitations, auditCitationsPreview, type AuditCitationStyle, type AuditCitationsResponse } from "../api/researchToolsApi.ts";
import { useDeskSession } from "../useDeskSession.ts";
import { getProject, listProjects, saveIntakeAnswers } from "../api/projectsApi.ts";
import { manuscriptAnswerPatch, readManuscriptMarkdown } from "../../domain/journal/manuscriptText.ts";
import { takeResearchHandoff } from "../researchTools/handoff.ts";
import { copyText } from "../researchTools/VerifiedSourceCard.tsx";
import { formatSourceList, inTextCitation, researchStyleId } from "../researchTools/sourceFormat.ts";
import { aiAccessLink } from "../ai/aiAccessLink.ts";
import {
  addReferenceDeduped,
  sortReferencesAlphabetically,
  type ReferenceDraft,
} from "../../domain/research/citationAudit.ts";
import type { VerifiedSource } from "../../domain/research/verifiedSource.ts";
import type { ProjectView } from "../types.ts";

/**
 * Citation Audit & Auto-Cite — a 3-step workspace. Step 1 takes the draft in
 * (drop a file, paste, or import from an existing workspace). Step 2 is the
 * split-pane audit studio: the annotated draft on the left, the actionable
 * inspector on the right; every fix and insert rewrites the working text and
 * the synchronized reference list. Step 3 is the clean finalized draft, the
 * before/after report and the sync back.
 */

type AuditStyle = AuditCitationStyle;

const STYLE_OPTIONS: Array<{ value: AuditStyle; label: string }> = [
  { value: "APA", label: "APA" },
  { value: "MLA", label: "MLA" },
  { value: "Chicago", label: "Chicago" },
  { value: "Chicago Notes", label: "Chicago Notes" },
  { value: "Harvard", label: "Harvard" },
  { value: "IEEE", label: "IEEE" },
  { value: "Vancouver", label: "Vancouver" },
];

interface WorkingCitation {
  key: string;
  start: number;
  end: number;
  raw: string;
  status: "verified" | "flagged";
  issue?: string;
  note?: string;
  replacement?: VerifiedSource;
  resolution: "none" | "replaced" | "fixed" | "dismissed";
}

interface WorkingClaim {
  key: string;
  start: number;
  end: number;
  sentence: string;
  reason: string;
  suggestions: VerifiedSource[];
  insertedIds: string[];
  dismissed: boolean;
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

const SAMPLE_PREVIEW_DRAFT =
  "Spaced repetition improves long-term knowledge retention across undergraduate medical curricula (Kumar, 2021). Retrieval practice outperforms repeated reading on delayed clinical reasoning assessments (Roediger & Karpicke, 2006). However, several popular mnemonics in online flashcards rely on fabricated statistics (Doe, 2099). Integrating scheduled review sessions into weekly anatomy labs increased exam scores across three cohorts (Dunlosky et al., 2013).";

export default function CitationAuditWorkspace() {
  const navigate = useNavigate();
  const session = useDeskSession();
  const isGuestPreview = session.status === "signed-out";
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [draftText, setDraftText] = useState("");
  const [style, setStyle] = useState<AuditStyle>("APA");
  const [verifyCitations, setVerifyCitations] = useState(true);
  const [detectClaims, setDetectClaims] = useState(true);
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [origin, setOrigin] = useState<{ projectId: string; workspace: string } | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditCitationsResponse | null>(null);
  const [citations, setCitations] = useState<WorkingCitation[]>([]);
  const [claims, setClaims] = useState<WorkingClaim[]>([]);
  const [workingText, setWorkingText] = useState("");
  const [references, setReferences] = useState<ReferenceDraft[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | "verified" | "flagged" | "claims">("all");
  /** The audit degrades without an AI; the reason shows inline instead of a blocking modal. */
  const [aiNotice, setAiNotice] = useState<{ code: string; message: string } | null>(null);
  const [fixedCount, setFixedCount] = useState(0);
  const [addedCount, setAddedCount] = useState(0);
  const [showDiff, setShowDiff] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const markRefs = useRef<Map<string, HTMLElement>>(new Map());
  const draftPaneRef = useRef<HTMLDivElement | null>(null);

  const scrollToMark = useCallback((key: string) => {
    const el = markRefs.current.get(key);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  const openFindings = useMemo(
    () => [
      ...citations.filter((c) => c.resolution === "none" && c.status === "flagged").map((c) => c.key),
      ...claims.filter((c) => !c.dismissed && c.insertedIds.length === 0).map((c) => c.key),
    ],
    [citations, claims],
  );

  const jumpToFinding = useCallback(
    (direction: 1 | -1) => {
      if (openFindings.length === 0) return;
      const idx = openFindings.indexOf(activeKey ?? "");
      const next = idx === -1
        ? (direction === 1 ? 0 : openFindings.length - 1)
        : (idx + direction + openFindings.length) % openFindings.length;
      setActiveKey(openFindings[next]);
      scrollToMark(openFindings[next]);
    },
    [openFindings, activeKey, scrollToMark],
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "ArrowDown") {
        e.preventDefault();
        jumpToFinding(1);
      } else if ((e.ctrlKey || e.metaKey) && e.key === "ArrowUp") {
        e.preventDefault();
        jumpToFinding(-1);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [jumpToFinding]);

  useEffect(() => {
    document.title = "Citation Audit & Auto-Cite | Ask Scholar";
  }, []);

  useEffect(() => {
    const handoff = takeResearchHandoff();
    if (handoff?.kind === "draft-to-audit" && handoff.draft?.text) {
      setDraftText(handoff.draft.text);
      if (handoff.draft.originProjectId && handoff.draft.originWorkspace) {
        setOrigin({ projectId: handoff.draft.originProjectId, workspace: handoff.draft.originWorkspace });
      }
    }
  }, []);

  const openImportPicker = useCallback(async () => {
    try {
      const response = await listProjects();
      setProjects(response.items);
    } catch {
      showAppToast("Could not list your projects.", "warning");
    }
  }, []);

  const importFromProject = useCallback(async (projectId: string) => {
    try {
      const project = await getProject(projectId);
      const answers = (project as unknown as { answers?: Record<string, unknown> }).answers ?? {};
      const text = readManuscriptMarkdown(answers as never);
      if (!text.trim()) {
        showAppToast("No manuscript text found in that project yet.", "warning");
        return;
      }
      setDraftText(text);
      setOrigin({ projectId, workspace: project.outputTypeId ?? "workspace" });
      showAppToast("Draft imported. Review the settings and run the audit.", "success", 2500);
    } catch {
      showAppToast("Could not import that draft.", "warning");
    }
  }, []);

  const runAudit = useCallback(async () => {
    const text = draftText.trim();
    if (text.length < 200 || auditing || (!verifyCitations && !detectClaims)) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAuditing(true);
    setError(null);
    try {
      const response = isGuestPreview
        ? await auditCitationsPreview({ text, citationStyle: style }, controller.signal)
        : await auditCitations({ text, citationStyle: style, verifyCitations, detectClaims }, controller.signal);
      setAiNotice(response.aiNotice ?? null);
      setAudit(response);
      setCitations(
        response.citations.map((c, i) => ({
          key: `cit-${i}`,
          start: c.span.start,
          end: c.span.end,
          raw: c.span.raw,
          status: c.status,
          issue: c.issue,
          note: c.note,
          replacement: c.replacement,
          resolution: "none",
        })),
      );
      setClaims(
        response.claims.map((c, i) => ({
          key: `claim-${i}`,
          start: c.start,
          end: c.end,
          sentence: c.sentence,
          reason: c.reason,
          suggestions: c.suggestions,
          insertedIds: [],
          dismissed: false,
        })),
      );
      const initialRefs = response.citations
        .filter((c) => c.status === "verified" && c.replacement)
        .reduce<ReferenceDraft[]>((list, c) => addReferenceDeduped(list, c.replacement as VerifiedSource), []);
      setReferences(initialRefs);
      setWorkingText(text);
      setFixedCount(0);
      setAddedCount(0);
      setStep(2);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "The audit could not run. Try again.");
    } finally {
      setAuditing(false);
    }
  }, [draftText, style, verifyCitations, detectClaims, auditing, isGuestPreview]);

  /** Applies a text edit, updates the edited finding's own range and shifts every later finding's offsets. */
  const applyEdit = useCallback((start: number, end: number, replacement: string) => {
    setWorkingText((prev) => prev.slice(0, start) + replacement + prev.slice(end));
    const delta = replacement.length - (end - start);
    const shift = <T extends { start: number; end: number }>(items: T[]) =>
      items.map((item) => {
        if (item.start === start && item.end === end) return { ...item, end: start + replacement.length };
        if (item.start >= end) return { ...item, start: item.start + delta, end: item.end + delta };
        return item;
      });
    setCitations((prev) => shift(prev));
    setClaims((prev) => shift(prev));
  }, []);

  const handleReplaceCitation = useCallback(
    (citation: WorkingCitation) => {
      if (!citation.replacement) return;
      const marker = inTextCitation(citation.replacement, style);
      const inText = citation.raw.startsWith("(") ? marker : marker.replace(/^\(|\)$/g, "");
      applyEdit(citation.start, citation.end, inText);
      setCitations((prev) =>
        prev.map((c) => (c.key === citation.key ? { ...c, resolution: "replaced" as const, status: "verified" as const } : c)),
      );
      setReferences((prev) => addReferenceDeduped(prev, citation.replacement as VerifiedSource));
      setFixedCount((n) => n + 1);
      showAppToast("Replaced with the verified citation.", "success", 2000);
    },
    [applyEdit, style],
  );

  const handleFixFormatting = useCallback(
    (citation: WorkingCitation) => {
      const target = citation.replacement;
      const inText = target
        ? citation.raw.startsWith("(")
          ? inTextCitation(target, style)
          : inTextCitation(target, style).replace(/^\(|\)$/g, "")
        : citation.raw.replace(/[()]/g, "").replace(/\s+/g, " ");
      applyEdit(citation.start, citation.end, inText);
      if (target) {
        setReferences((prev) => addReferenceDeduped(prev, target));
      }
      setCitations((prev) => prev.map((c) => (c.key === citation.key ? { ...c, resolution: "fixed" as const } : c)));
      setFixedCount((n) => n + 1);
      showAppToast("Citation formatting fixed.", "success", 2000);
    },
    [applyEdit, style],
  );

  const handleDismissCitation = useCallback((citation: WorkingCitation) => {
    setCitations((prev) => prev.map((c) => (c.key === citation.key ? { ...c, resolution: "dismissed" as const } : c)));
  }, []);

  const handleInsertClaimCitation = useCallback(
    (claim: WorkingClaim, source: VerifiedSource) => {
      const marker = inTextCitation(source, style);
      const punct = /[.!?]+$/u.exec(workingText.slice(claim.start, claim.end))?.[0] ?? "";
      const body = workingText.slice(claim.start, claim.end - punct.length);
      const replacement = `${body} ${marker}${punct}`;
      applyEdit(claim.start, claim.end, replacement);
      setClaims((prev) =>
        prev.map((c) => (c.key === claim.key ? { ...c, insertedIds: [...c.insertedIds, source.id] } : c)),
      );
      setReferences((prev) => addReferenceDeduped(prev, source));
      setAddedCount((n) => n + 1);
      showAppToast("Citation inserted and added to the references.", "success", 2000);
    },
    [applyEdit, style, workingText],
  );

  const handleDismissClaim = useCallback((claim: WorkingClaim) => {
    setClaims((prev) => prev.map((c) => (c.key === claim.key ? { ...c, dismissed: true } : c)));
  }, []);

  const activeCitations = citations.filter((c) => c.resolution === "none" || c.resolution === "replaced" || c.resolution === "fixed");
  const flaggedCount = citations.filter((c) => c.resolution === "none" && c.status === "flagged").length;
  const openClaims = claims.filter((c) => !c.dismissed && c.insertedIds.length === 0);
  const healthScore = audit ? Math.max(0, Math.round((healthScoreNow(activeCitations, openClaims.length)))) : 100;
  const formattedReferences = useMemo(
    () => formatSourceList(sortReferencesAlphabetically(references).map((r) => r.source), researchStyleId(style)),
    [references, style],
  );

  const handleSyncBack = useCallback(async () => {
    if (!origin) return;
    try {
      const project = await getProject(origin.projectId);
      const answers = (project as unknown as { answers?: Record<string, unknown> }).answers ?? {};
      await saveIntakeAnswers(origin.projectId, manuscriptAnswerPatch(workingText + "\n\n## References\n\n" + formattedReferences.join("\n\n"), answers as never));
      showAppToast("Clean draft synced back to the original workspace.", "success", 3000);
    } catch {
      showAppToast("Could not sync back to the original workspace.", "error");
    }
  }, [origin, workingText, formattedReferences]);

  /** Annotated draft segments: citations and claims highlighted in place. */
  const segments = useMemo(() => {
    const marks: Array<{ start: number; end: number; kind: "verified" | "flagged" | "claim"; key: string }> = [];
    for (const c of citations) {
      if (c.resolution === "dismissed") continue;
      marks.push({ start: c.start, end: c.end, kind: c.status === "verified" || c.resolution !== "none" ? "verified" : "flagged", key: c.key });
    }
    for (const c of claims) {
      if (c.dismissed || c.insertedIds.length > 0) continue;
      marks.push({ start: c.start, end: c.end, kind: "claim", key: c.key });
    }
    marks.sort((a, b) => a.start - b.start);
    const out: Array<{ text: string; kind?: string; key?: string }> = [];
    let cursor = 0;
    for (const mark of marks) {
      if (mark.start < cursor) continue;
      if (mark.start > cursor) out.push({ text: workingText.slice(cursor, mark.start) });
      out.push({ text: workingText.slice(mark.start, mark.end), kind: mark.kind, key: mark.key });
      cursor = mark.end;
    }
    if (cursor < workingText.length) out.push({ text: workingText.slice(cursor) });
    return out;
  }, [citations, claims, workingText]);

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-ink-850">
      <header className="sticky top-0 z-10 border-0 bg-[color:var(--surface-canvas)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-3">
          <button
            type="button"
            onClick={() => (step === 3 ? setStep(2) : step === 2 ? setStep(1) : navigate(isGuestPreview ? "/" : "/projects"))}
            aria-label="Back"
            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-full px-2 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white sm:min-h-9 sm:min-w-9"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{step === 2 ? "Back to intake" : step === 3 ? "Back to audit studio" : isGuestPreview ? "Home" : "Back to projects"}</span>
          </button>
          <div className="min-w-0 flex-1 text-center">
            <h1 className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Citation Audit & Auto-Cite</h1>
            <p className="hidden text-[11px] text-neutral-500 dark:text-neutral-400 sm:block">
              {isGuestPreview
                ? "Free preview · Verify up to 5 citations against Crossref & Semantic Scholar"
                : `Step ${step} of 3 · ${step === 1 ? "Draft intake" : step === 2 ? "Audit studio" : "Clean draft & report"}`}
            </p>
          </div>
          {isGuestPreview ? (
            <button
              type="button"
              onClick={() => navigate("/signup?redirect=%2Fcitation-audit")}
              className="inline-flex cursor-pointer items-center rounded-full bg-[color:var(--accent-solid)] px-3 py-1.5 text-[11px] font-semibold text-[color:var(--text-inverse)] transition-opacity hover:opacity-90"
            >
              Sign up free
            </button>
          ) : (
            <button
              type="button"
              data-compact="true"
              onClick={() => navigate(aiAccessLink({ from: "/citation-audit" }))}
              className="inline-flex cursor-pointer items-center rounded-full px-2.5 py-1 text-[11px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-white/10 dark:hover:text-white"
            >
              AI Access
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 pb-16 pt-6">
        {step === 1 && (
          <section aria-label="Draft intake" className="flex flex-col gap-4">
            {isGuestPreview ? (
              <div
                data-testid="citation-audit-preview-banner"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-0 bg-[color:var(--surface-raised)] px-4 py-3.5 shadow-[var(--shadow-sm)]"
              >
                <p className="text-xs text-[color:var(--text-secondary)]">
                  <span className="font-semibold text-[color:var(--text-primary)]">Free preview:</span> Paste text below to verify up to 5 citations live against Crossref &amp; Semantic Scholar. Sign up free to upload PDF/DOCX drafts, detect unsupported claims, and auto-insert citations.
                </p>
                <button
                  type="button"
                  onClick={() => setDraftText(SAMPLE_PREVIEW_DRAFT)}
                  className="shrink-0 cursor-pointer rounded-full bg-[color:var(--surface-inset)] px-3 py-1.5 text-[11px] font-semibold text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]"
                >
                  Try sample draft
                </button>
              </div>
            ) : (
              <SharedFileDropzone
                label="Drop your manuscript here (.docx, .pdf, .txt or .md)"
                hint="The draft loads below — review or edit it before auditing"
                accept={["docx", "pdf", "txt", "md"]}
                onFiles={(files) => {
                  reportParsedFiles(files);
                  setDraftText(files[0].text);
                }}
              />
            )}

            <div className="rounded-2xl border-0 bg-[color:var(--surface-raised)] p-5 shadow-[var(--shadow-sm)]">
              <label htmlFor="citation-audit-text" className="text-xs font-semibold text-[color:var(--text-primary)]">
                Or paste your draft
              </label>
              <textarea
                id="citation-audit-text"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                rows={10}
                placeholder="Paste the text you want audited — with its citations and reference list…"
                className="mt-2 w-full resize-none rounded-xl border-0 bg-[color:var(--surface-inset)] px-3.5 py-2.5 text-sm leading-relaxed text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[color:var(--focus-ring)]"
              />
              <p className="mt-1 text-[11px] text-[color:var(--text-muted)]">{draftText.trim().length} characters</p>
              {draftText.trim().length < 200 && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">Minimum 200 characters ({draftText.trim().length}/200)</p>
              )}
              {!verifyCitations && !detectClaims && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">Select at least one audit check</p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-[color:var(--text-secondary)]">
                  <span>Citation style</span>
                  <span className="relative inline-flex items-center">
                    <select
                      value={style}
                      onChange={(e) => setStyle(e.target.value as AuditStyle)}
                      className="appearance-none cursor-pointer rounded-lg border-0 bg-[color:var(--surface-inset)] pl-2.5 pr-7 py-1.5 text-xs text-[color:var(--text-primary)]"
                    >
                      {STYLE_OPTIONS.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[color:var(--text-muted)]" aria-hidden="true" />
                  </span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300">
                  <input type="checkbox" checked={verifyCitations} onChange={(e) => setVerifyCitations(e.target.checked)} className="h-3.5 w-3.5 cursor-pointer accent-[color:var(--research)]" />
                  Verify existing citations
                </label>
                <label className={`flex items-center gap-1.5 text-xs ${isGuestPreview ? "cursor-not-allowed text-[color:var(--text-muted)]" : "cursor-pointer text-neutral-600 dark:text-neutral-300"}`}>
                  <input
                    type="checkbox"
                    checked={isGuestPreview ? false : detectClaims}
                    disabled={isGuestPreview}
                    onChange={(e) => setDetectClaims(e.target.checked)}
                    className="h-3.5 w-3.5 cursor-pointer accent-[color:var(--research)] disabled:cursor-not-allowed"
                  />
                  {isGuestPreview ? "Detect unsupported claims (sign in free)" : "Detect unsupported claims"}
                </label>
              </div>

              {!isGuestPreview && (
                <div className="mt-4 border-t border-neutral-100 pt-3 dark:border-white/5">
                <button
                  type="button"
                  onClick={() => void openImportPicker()}
                  className="cursor-pointer text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
                >
                  Import from an existing workspace…
                </button>
                {projects.length > 0 && (
                  <select
                    onChange={(e) => e.target.value && void importFromProject(e.target.value)}
                    aria-label="Import a saved draft"
                    defaultValue=""
                    className="ml-2 cursor-pointer rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-white/10 dark:bg-ink-800 dark:text-neutral-100"
                  >
                    <option value="">Choose a project…</option>
                    {projects.map((p) => (
                      <option key={p.projectId} value={p.projectId}>
                        {p.title || p.projectId}
                      </option>
                    ))}
                  </select>
                )}
                {origin && (
                  <p className="mt-1 text-[11px] text-neutral-400 dark:text-neutral-500">
                    Imported from project {origin.projectId} — the clean draft can be synced back at the end.
                  </p>
                )}
                </div>
              )}

              {error && (
                <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                  {error}{" "}
                  <button
                    type="button"
                    onClick={() => void runAudit()}
                    disabled={auditing || draftText.trim().length < 200}
                    className="cursor-pointer font-semibold underline underline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Try again
                  </button>
                </p>
                )}

              <button
                type="button"
                onClick={() => void runAudit()}
                disabled={auditing || draftText.trim().length < 200 || (!verifyCitations && !detectClaims)}
                className="mt-4 inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[color:var(--accent-solid)] px-6 py-2.5 text-xs font-semibold text-[color:var(--text-inverse)] transition-all hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {auditing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Running citation audit…</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Run citation audit</span>
                  </>
                )}
              </button>
            </div>
          </section>
        )}

        {step === 2 && audit && (
          <section aria-label="Audit studio" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-neutral-200/90 bg-white p-3 dark:border-white/10 dark:bg-ink-750">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-neutral-900 px-3 py-1 text-xs font-semibold text-white dark:bg-white dark:text-neutral-900">
                Audit health: {healthScore}%
              </span>
              <button type="button" onClick={() => { setActiveKey(null); setStatusFilter("all"); }} aria-pressed={statusFilter === "all"} className={`cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors ${statusFilter === "all" ? "bg-neutral-100 dark:bg-white/10" : "hover:bg-neutral-100 dark:hover:bg-white/10"} text-neutral-600 dark:text-neutral-300`}>
                All ({citations.length + claims.length})
              </button>
              <button type="button" onClick={() => { setActiveKey(null); setStatusFilter("verified"); }} aria-pressed={statusFilter === "verified"} className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors ${statusFilter === "verified" ? "bg-emerald-100 dark:bg-emerald-500/20" : "bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20"} text-emerald-700 dark:text-emerald-300`}>
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Verified ({citations.filter((c) => c.status === "verified" || c.resolution === "replaced" || c.resolution === "fixed").length})
              </button>
              <button type="button" onClick={() => { setActiveKey(null); setStatusFilter("flagged"); }} aria-pressed={statusFilter === "flagged"} className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors ${statusFilter === "flagged" ? "bg-red-100 dark:bg-red-500/20" : "bg-red-50 hover:bg-red-100 dark:bg-red-500/10 dark:hover:bg-red-500/20"} text-red-600 dark:text-red-400`}>
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Flagged ({flaggedCount})
              </button>
              <button type="button" onClick={() => { setActiveKey(null); setStatusFilter("claims"); }} aria-pressed={statusFilter === "claims"} className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors ${statusFilter === "claims" ? "bg-violet-100 dark:bg-violet-500/20" : "bg-violet-50 hover:bg-violet-100 dark:bg-violet-500/10 dark:hover:bg-violet-500/20"} text-violet-700 dark:text-violet-300`}>
                <FileWarning className="h-3.5 w-3.5" aria-hidden="true" /> Unsupported claims ({openClaims.length})
              </button>
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => jumpToFinding(-1)}
                  disabled={openFindings.length === 0}
                  title="Previous open finding (Ctrl+↑)"
                  aria-label="Previous open finding"
                  className="inline-flex cursor-pointer items-center justify-center rounded-full border border-neutral-200 w-7 h-7 text-neutral-500 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-neutral-400 dark:hover:bg-white/10"
                >
                  <ChevronDown className="h-3.5 w-3.5 rotate-180" aria-hidden="true" />
                </button>
                <span className="text-[11px] text-neutral-400 dark:text-neutral-500 tabular-nums">
                  {openFindings.length > 0 ? `${openFindings.indexOf(activeKey ?? "") + 1}/${openFindings.length}` : "0/0"}
                </span>
                <button
                  type="button"
                  onClick={() => jumpToFinding(1)}
                  disabled={openFindings.length === 0}
                  title="Next open finding (Ctrl+↓)"
                  aria-label="Next open finding"
                  className="inline-flex cursor-pointer items-center justify-center rounded-full border border-neutral-200 w-7 h-7 text-neutral-500 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/10 dark:text-neutral-400 dark:hover:bg-white/10"
                >
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => (isGuestPreview ? navigate("/signup?redirect=%2Fcitation-audit") : setStep(3))}
                  className="ml-1 cursor-pointer rounded-full bg-[color:var(--research)] px-4 py-1.5 text-xs font-semibold text-white transition-transform hover:opacity-90 active:scale-95"
                >
                  {isGuestPreview ? "Sign up free to auto-fix & export →" : "Finalize & review clean draft →"}
                </button>
              </div>
            </div>

            {aiNotice && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border-0 bg-[color:var(--state-warning-subtle)] px-4 py-3 text-xs text-[color:var(--text-primary)]">
                <span>{aiNotice.message || "No AI could run the matcher, so citations are verified structurally only."}</span>
                <button
                  type="button"
                  onClick={() =>
                    navigate(isGuestPreview ? "/signup?redirect=%2Fcitation-audit" : aiAccessLink({ from: "/citation-audit" }))
                  }
                  className="cursor-pointer font-semibold text-[color:var(--accent)] underline underline-offset-2"
                >
                  {isGuestPreview ? "Sign up free" : "Open AI Access"}
                </button>
              </div>
            )}

            {audit?.truncated && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300">
                Your draft carries {audit.totalCitationsFound} citations; the first {audit.auditedCitations} were audited. Resolve these, then run the audit again to cover the rest.
              </p>
            )}

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
                {error}
              </p>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <div ref={draftPaneRef} className="rounded-2xl border border-neutral-200/90 bg-white p-5 dark:border-white/10 dark:bg-ink-750 lg:max-h-[70vh] lg:overflow-y-auto">
                <h2 className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">Annotated draft</h2>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-neutral-800 dark:text-neutral-200">
                  {segments.map((segment, i) =>
                    segment.kind ? (
                      <mark
                        key={i}
                        ref={(el) => {
                          if (el && segment.key) markRefs.current.set(segment.key, el);
                          else if (segment.key) markRefs.current.delete(segment.key);
                        }}
                        onClick={() => setActiveKey(segment.key ?? null)}
                        className={`cursor-pointer rounded px-0.5 ${
                          segment.kind === "verified"
                            ? "bg-emerald-100 text-emerald-900 hover:bg-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-200"
                            : segment.kind === "flagged"
                              ? "bg-red-100 text-red-900 hover:bg-red-200 dark:bg-red-500/20 dark:text-red-200"
                              : "bg-violet-100 text-violet-900 hover:bg-violet-200 dark:bg-violet-500/20 dark:text-violet-200"
                        } ${activeKey === segment.key ? "ring-2 ring-[color:var(--research)]" : ""}`}
                      >
                        {segment.text}
                      </mark>
                    ) : (
                      <span key={i}>{segment.text}</span>
                    ),
                  )}
                </p>
              </div>

              <div className="flex flex-col gap-3 lg:max-h-[70vh] lg:overflow-y-auto" role="list" aria-label="Audit findings">
                {citations
                  .filter((c) => c.resolution === "none")
                  .filter((c) => statusFilter === "all" || statusFilter === "verified" || statusFilter === "flagged")
                  .filter((c) => statusFilter === "all" || (statusFilter === "verified" ? c.status === "verified" : c.status === "flagged"))
                  .filter((c) => activeKey === null || activeKey === c.key)
                  .map((citation) => (
                    <article
                      key={citation.key}
                      id={citation.key}
                      role="listitem"
                      onClick={() => { setActiveKey(citation.key); scrollToMark(citation.key); }}
                      className={`cursor-pointer rounded-2xl border p-4 transition-shadow hover:shadow-md ${citation.status === "flagged" ? "border-red-200 bg-red-50/50 dark:border-red-500/20 dark:bg-red-500/5" : "border-emerald-200 bg-emerald-50/50 dark:border-emerald-500/20 dark:bg-emerald-500/5"} ${activeKey === citation.key ? "ring-2 ring-[color:var(--research)]" : ""}`}
                    >
                      <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                        {citation.raw}
                      </p>
                      {citation.status === "flagged" ? (
                        <>
                          <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                            {citation.issue === "retracted"
                              ? "Retracted paper — do not cite it."
                              : citation.issue === "claim_not_supported"
                                ? "Claim not supported by the cited abstract."
                                : citation.issue === "author_year_mismatch"
                                  ? "Author/year mismatch."
                                  : citation.note || "Citation not found in scholarly indexes — it may be hallucinated."}
                          </p>
                          {citation.replacement && (
                            <div className="mt-2 rounded-xl bg-white px-3 py-2 dark:bg-ink-800">
                              <p className="text-[11px] font-medium text-neutral-700 dark:text-neutral-300">Closest verified paper</p>
                              <p className="mt-0.5 text-[11px] text-neutral-600 dark:text-neutral-400">
                                {citation.replacement.authors.slice(0, 2).join(", ")}{citation.replacement.authors.length > 2 ? " et al." : ""} ({citation.replacement.year ?? "n.d."}). {citation.replacement.title}
                              </p>
                              {citation.replacement.doi && (
                                <a href={`https://doi.org/${citation.replacement.doi}`} target="_blank" rel="noopener noreferrer" className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400">
                                  DOI: {citation.replacement.doi}
                                </a>
                              )}
                            </div>
                          )}
                          <div className="mt-3 flex flex-wrap gap-2">
                            {isGuestPreview ? (
                              <button
                                type="button"
                                onClick={() => navigate("/signup?redirect=%2Fcitation-audit")}
                                className="cursor-pointer rounded-full bg-[color:var(--accent-solid)] px-3 py-1.5 text-[11px] font-semibold text-[color:var(--text-inverse)] transition-opacity hover:opacity-90"
                              >
                                Sign up free to auto-fix &amp; insert
                              </button>
                            ) : (
                              <>
                                {citation.replacement && (
                                  <button type="button" onClick={() => handleReplaceCitation(citation)} className="cursor-pointer rounded-full bg-neutral-900 px-3 py-1.5 text-[11px] font-semibold text-white transition-transform hover:bg-neutral-800 active:scale-95 dark:bg-white dark:text-neutral-900">
                                    Replace with verified citation
                                  </button>
                                )}
                                <button type="button" onClick={() => handleFixFormatting(citation)} className="cursor-pointer rounded-full border border-neutral-300 px-3 py-1.5 text-[11px] font-semibold text-neutral-700 transition-colors hover:bg-neutral-100 dark:border-white/15 dark:text-neutral-200 dark:hover:bg-white/10">
                                  Fix formatting
                                </button>
                              </>
                            )}
                            <button type="button" onClick={() => handleDismissCitation(citation)} className="cursor-pointer rounded-full border border-neutral-200 px-3 py-1.5 text-[11px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-400 dark:hover:bg-white/10">
                              Dismiss
                            </button>
                          </div>
                        </>
                      ) : (
                        <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">Verified against scholarly indexes.</p>
                      )}
                    </article>
                  ))}

                {claims
                  .filter((c) => !c.dismissed && c.insertedIds.length === 0)
                  .filter((c) => statusFilter === "all" || statusFilter === "claims")
                  .filter((c) => activeKey === null || activeKey === c.key)
                  .map((claim) => (
                    <article
                      key={claim.key}
                      id={claim.key}
                      role="listitem"
                      onClick={() => { setActiveKey(claim.key); scrollToMark(claim.key); }}
                      className={`cursor-pointer rounded-2xl border border-violet-200 bg-violet-50/50 p-4 transition-shadow hover:shadow-md dark:border-violet-500/20 dark:bg-violet-500/5 ${activeKey === claim.key ? "ring-2 ring-[color:var(--research)]" : ""}`}
                    >
                      <p className="text-xs italic leading-relaxed text-neutral-800 dark:text-neutral-200">“{claim.sentence}”</p>
                      <p className="mt-1 text-[11px] text-violet-700 dark:text-violet-300">{claim.reason}</p>
                      <div className="mt-2 flex flex-col gap-2">
                        {claim.suggestions.map((source) => (
                          <div key={source.id} className="rounded-xl bg-white px-3 py-2 dark:bg-ink-800">
                            <p className="text-[11px] font-medium text-neutral-700 dark:text-neutral-300">
                              {source.authors.slice(0, 2).join(", ")}{source.authors.length > 2 ? " et al." : ""} ({source.year ?? "n.d."}). {source.title}
                            </p>
                            <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">{source.abstract.slice(0, 160)}…</p>
                            <div className="mt-1.5 flex items-center gap-2">
                              <button type="button" onClick={() => handleInsertClaimCitation(claim, source)} className="cursor-pointer rounded-full bg-violet-600 px-3 py-1 text-[11px] font-semibold text-white transition-transform hover:bg-violet-700 active:scale-95">
                                Insert citation
                              </button>
                              {source.doi && (
                                <a href={`https://doi.org/${source.doi}`} target="_blank" rel="noopener noreferrer" className="text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400">
                                  DOI: {source.doi}
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                      <button type="button" onClick={() => handleDismissClaim(claim)} className="mt-2 cursor-pointer rounded-full border border-neutral-200 px-3 py-1 text-[11px] font-medium text-neutral-500 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-400 dark:hover:bg-white/10">
                        Dismiss
                      </button>
                    </article>
                  ))}

                {citations.filter((c) => c.resolution === "none").length === 0 && openClaims.length === 0 && (
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center text-sm text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-300">
                    Every finding is resolved. Finalize to review the clean draft.
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {step === 3 && (
          <section aria-label="Clean finalized draft" className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-neutral-200/90 bg-white p-4 text-center dark:border-white/10 dark:bg-ink-750">
                <p className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">{audit?.auditedCitations ?? 0}</p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Citations audited</p>
              </div>
              <div className="rounded-2xl border border-emerald-200/90 bg-white p-4 text-center dark:border-emerald-500/20 dark:bg-ink-750">
                <p className="text-lg font-semibold text-emerald-600 dark:text-emerald-400">{fixedCount}</p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Citations fixed</p>
              </div>
              <div className="rounded-2xl border border-violet-200/90 bg-white p-4 text-center dark:border-violet-500/20 dark:bg-ink-750">
                <p className="text-lg font-semibold text-violet-600 dark:text-violet-400">{addedCount}</p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Citations added</p>
              </div>
              <div className="rounded-2xl border border-neutral-200/90 bg-white p-4 text-center dark:border-white/10 dark:bg-ink-750">
                <p className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">{flaggedCount + openClaims.length}</p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Remaining flags</p>
              </div>
            </div>

            <div className="rounded-2xl border border-neutral-200/90 bg-white p-6 dark:border-white/10 dark:bg-ink-750">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">
                  {showDiff ? "Before / after comparison" : "Clean draft preview"}
                </h2>
                <button
                  type="button"
                  onClick={() => setShowDiff((v) => !v)}
                  aria-pressed={showDiff}
                  className="cursor-pointer rounded-full border border-neutral-200 px-3 py-1 text-[11px] font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
                >
                  {showDiff ? "Show clean draft" : "Show changes (before → after)"}
                </button>
              </div>
              {showDiff ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">Original draft</p>
                    <p className="mt-1 max-h-[40vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-neutral-50 p-3 text-xs leading-6 text-neutral-700 dark:bg-ink-800 dark:text-neutral-300">{draftText}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">Clean draft (after fixes)</p>
                    <p className="mt-1 max-h-[40vh] overflow-y-auto whitespace-pre-wrap rounded-xl bg-emerald-50/50 p-3 text-xs leading-6 text-neutral-800 dark:bg-emerald-500/5 dark:text-neutral-200">{workingText}</p>
                  </div>
                </div>
              ) : (
                <p className="mt-3 max-h-[40vh] overflow-y-auto whitespace-pre-wrap text-sm leading-7 text-neutral-800 dark:text-neutral-200">{workingText}</p>
              )}
              <h3 className="mt-6 text-xs font-semibold text-neutral-900 dark:text-neutral-100">References ({formattedReferences.length})</h3>
              <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5">
                {formattedReferences.map((ref, i) => (
                  <li key={i} className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">{ref}</li>
                ))}
              </ol>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void copyText(`${workingText}\n\nReferences\n\n${formattedReferences.join("\n\n")}`, "Clean draft")}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy clean draft
              </button>
              <button
                type="button"
                onClick={() => downloadFile("clean-draft.txt", `${workingText}\n\nReferences\n\n${formattedReferences.join("\n\n")}`, "text/plain")}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export document
              </button>
              {origin && (
                <button
                  type="button"
                  onClick={() => void handleSyncBack()}
                  className="cursor-pointer rounded-full bg-[color:var(--research)] px-4 py-1.5 text-xs font-semibold text-white transition-transform hover:opacity-90 active:scale-95"
                >
                  Sync back to original workspace
                </button>
              )}
              <button
                type="button"
                onClick={() => setStep(2)}
                className="ml-auto cursor-pointer rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
              >
                Return to audit studio
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function healthScoreNow(citations: WorkingCitation[], openClaims: number): number {
  if (citations.length === 0) return openClaims === 0 ? 100 : Math.max(0, 100 - openClaims * 10);
  const flagged = citations.filter((c) => c.status === "flagged" && c.resolution === "none").length;
  return Math.max(0, Math.round(100 - ((flagged + openClaims) / (citations.length + openClaims)) * 100));
}
