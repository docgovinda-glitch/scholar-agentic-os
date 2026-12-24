import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileUp,
  FolderOpen,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from "lucide-react";
import { SharedFileDropzone, reportParsedFiles } from "../../components/shared/SharedFileDropzone.tsx";
import { showAppToast } from "../../components/ui/FeedbackSystem.tsx";
import {
  paraphraseSentenceAlternatives,
  paraphraseText,
  type ParaphraseTextResponse,
} from "../api/researchToolsApi.ts";
import { getProject, listProjects } from "../api/projectsApi.ts";
import { readManuscriptMarkdown } from "../../domain/journal/manuscriptText.ts";
import { saveResearchHandoff } from "../researchTools/handoff.ts";
import { aiAccessLink } from "../ai/aiAccessLink.ts";
import { useDeskSession } from "../useDeskSession.ts";
import {
  analyzeProseSignals,
  auditPreservedTokens,
  computeWordDiff,
  splitSentencesForParaphraser,
  type ParaphraserDialect,
  type ParaphraserStrength,
  type ParaphraserTone,
  type SentenceHotspot,
  type SentenceSpan,
} from "../../domain/research/paraphraser.ts";
import type { ProjectView } from "../types.ts";
import { ParaphraserMetricsBar } from "./ParaphraserMetricsBar.tsx";

const TONE_OPTIONS: Array<{ value: ParaphraserTone; label: string; hint: string }> = [
  { value: "academic", label: "Academic", hint: "Scholarly, precise, peer-reviewable" },
  { value: "natural", label: "Natural", hint: "Fluid editorial essay prose" },
  { value: "formal", label: "Formal", hint: "Executive reports & policy briefs" },
  { value: "concise", label: "Concise", hint: "Tighter, direct, 10–20% shorter" },
  { value: "conversational", label: "Conversational", hint: "Plain, approachable seminar voice" },
];

const STRENGTH_OPTIONS: Array<{ value: ParaphraserStrength; label: string; desc: string }> = [
  { value: "light", label: "Light", desc: "Fixes clichés & flow, keeps your phrasing" },
  { value: "balanced", label: "Balanced", desc: "De-anchors cadence & transitions naturally" },
  { value: "deep", label: "Deep · 2-Pass", desc: "Semantic de-anchoring + surgical hotspot polish" },
];

const SAMPLE_AI_DRAFT = `In today's fast-paced digital landscape, artificial intelligence plays a crucial role in transforming modern higher education (Smith & Patel, 2024). Furthermore, automated tutoring platforms delve into individual student learning trajectories, thereby enabling tailored pedagogical interventions across large undergraduate cohorts. Moreover, it is worth noting that these multifaceted systems serve as a testament to the groundbreaking potential of adaptive algorithms, which improved exam pass rates by 14.2% (p < 0.01) across three longitudinal trials (Chen et al., 2023).

Additionally, institutional leaders must navigate the complexities of academic governance to foster equitable access. Consequently, leveraging transparent evaluation frameworks is paramount for maintaining scholarly rigor and ensuring seamless integration into university curricula. In conclusion, it is clear that a holistic approach underscores the pivotal shift toward human-centered educational technology.`;

type OutputViewMode = "clean" | "sentences" | "diff";

function downloadPlainText(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ParaphraserWorkspace() {
  const navigate = useNavigate();
  const session = useDeskSession();
  const isLocalhost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  const canRunAi = session.status === "signed-in" || isLocalhost;

  const [inputText, setInputText] = useState("");
  const [tone, setTone] = useState<ParaphraserTone>("academic");
  const [strength, setStrength] = useState<ParaphraserStrength>("balanced");
  const [dialect, setDialect] = useState<ParaphraserDialect>("en-GB");
  const [preserveCitations, setPreserveCitations] = useState(true);
  const [styleSample, setStyleSample] = useState("");
  const [showStyleSample, setShowStyleSample] = useState(false);
  const [showDropzone, setShowDropzone] = useState(false);
  const [inspectInputTells, setInspectInputTells] = useState(false);

  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [showProjectMenu, setShowProjectMenu] = useState(false);
  const [loadingProjects, setLoadingProjects] = useState(false);

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<ParaphraseTextResponse | null>(null);
  const [outputText, setOutputText] = useState("");
  const [outputView, setOutputView] = useState<OutputViewMode>("clean");

  // Interactive sentence rewrite state
  const [activeSentenceIndex, setActiveSentenceIndex] = useState<number | null>(null);
  const [loadingAlternatives, setLoadingAlternatives] = useState(false);
  const [rewritingHotspots, setRewritingHotspots] = useState(false);
  const [alternatives, setAlternatives] = useState<string[]>([]);
  const [alternativesError, setAlternativesError] = useState<string | null>(null);

  // Copy feedback state (Modern Web Guidance accessible live status + VoiceOver repeat safety)
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [copyStatusMessage, setCopyStatusMessage] = useState("");
  const lastCopyMessageRef = useRef("");
  const copyTimerRef = useRef<number | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const altAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      altAbortRef.current?.abort();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Instant, zero-cost client-side stylometric diagnostics on input text
  const liveInputDiagnostics = useMemo(() => analyzeProseSignals(inputText), [inputText]);

  // Recompute after-metrics and locked-fact integrity live if the user edits or swaps sentences
  const liveAfterDiagnostics = useMemo(
    () => (outputText ? analyzeProseSignals(outputText) : null),
    [outputText],
  );

  const liveCitationIntegrity = useMemo(
    () =>
      outputText && inputText.trim()
        ? auditPreservedTokens(inputText.trim(), outputText)
        : response?.citationIntegrity ?? null,
    [inputText, outputText, response?.citationIntegrity],
  );

  const hotspotBySentenceIndex = useMemo(() => {
    const map = new Map<number, SentenceHotspot>();
    for (const h of liveAfterDiagnostics?.hotspotSentences ?? []) {
      map.set(h.sentenceIndex, h);
    }
    return map;
  }, [liveAfterDiagnostics]);

  const outputSentences = useMemo(
    () => (outputText ? splitSentencesForParaphraser(outputText) : []),
    [outputText],
  );

  const diffSegments = useMemo(
    () => (outputView === "diff" && outputText ? computeWordDiff(inputText.trim(), outputText) : []),
    [outputView, inputText, outputText],
  );

  const highlightedInputNodes = useMemo(() => {
    if (!inspectInputTells || !inputText) return null;
    const spans = liveInputDiagnostics.flaggedPhrases;
    if (spans.length === 0) return [{ kind: "plain" as const, text: inputText, key: "p-0" }];
    const nodes: Array<
      | { kind: "plain"; text: string; key: string }
      | { kind: "flag"; text: string; category: "cliche" | "transition" | "filler"; key: string }
    > = [];
    let cursor = 0;
    for (const sp of spans) {
      if (sp.start > cursor) {
        nodes.push({ kind: "plain", text: inputText.slice(cursor, sp.start), key: `p-${cursor}` });
      }
      nodes.push({
        kind: "flag",
        text: inputText.slice(sp.start, sp.end),
        category: sp.category,
        key: `f-${sp.start}`,
      });
      cursor = sp.end;
    }
    if (cursor < inputText.length) {
      nodes.push({ kind: "plain", text: inputText.slice(cursor), key: `p-${cursor}` });
    }
    return nodes;
  }, [inspectInputTells, inputText, liveInputDiagnostics.flaggedPhrases]);

  const handleOpenProjectMenu = useCallback(async () => {
    if (showProjectMenu) {
      setShowProjectMenu(false);
      return;
    }
    setShowProjectMenu(true);
    if (projects.length > 0) return;
    setLoadingProjects(true);
    try {
      const res = await listProjects();
      setProjects(res.items ?? []);
    } catch {
      showAppToast("Could not load your projects.", "warning");
      setShowProjectMenu(false);
    } finally {
      setLoadingProjects(false);
    }
  }, [showProjectMenu, projects.length]);

  const handleImportProject = useCallback(async (projectId: string) => {
    setShowProjectMenu(false);
    try {
      const project = await getProject(projectId);
      const answers = (project as unknown as { answers?: Record<string, unknown> }).answers ?? {};
      const text = readManuscriptMarkdown(answers as never);
      if (!text.trim()) {
        showAppToast("No manuscript text found in that project yet.", "warning");
        return;
      }
      setInputText(text);
      setError(null);
      showAppToast("Imported draft from project.", "success", 2500);
    } catch {
      showAppToast("Could not import draft from that project.", "warning");
    }
  }, []);

  const runParaphraser = useCallback(
    async (sourceOverride?: string) => {
      const text = (sourceOverride ?? inputText).trim();
      if (text.length < 30 || running) return;
      if (!canRunAi) {
        navigate("/signup?redirect=%2Fparaphraser");
        return;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setRunning(true);
      setError(null);
      setActiveSentenceIndex(null);
      setAlternatives([]);
      setAlternativesError(null);
      try {
        const res = await paraphraseText(
          {
            text,
            tone,
            strength,
            dialect,
            preserveCitations,
            styleSample: styleSample.trim() || undefined,
          },
          controller.signal,
        );
        setResponse(res);
        setOutputText(res.result);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not paraphrase text. Try again.");
      } finally {
        setRunning(false);
      }
    },
    [inputText, running, canRunAi, navigate, tone, strength, dialect, preserveCitations, styleSample],
  );

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    setRunning(false);
  }, []);

  const handleRefineOutputAgain = useCallback(() => {
    if (!outputText.trim()) return;
    setInputText(outputText);
    void runParaphraser(outputText);
  }, [outputText, runParaphraser]);

  const handleSelectSentence = useCallback(
    async (sentence: SentenceSpan) => {
      if (!canRunAi) {
        navigate("/signup?redirect=%2Fparaphraser");
        return;
      }
      if (activeSentenceIndex === sentence.index) {
        setActiveSentenceIndex(null);
        setAlternatives([]);
        return;
      }
      altAbortRef.current?.abort();
      const controller = new AbortController();
      altAbortRef.current = controller;
      setActiveSentenceIndex(sentence.index);
      setLoadingAlternatives(true);
      setAlternatives([]);
      setAlternativesError(null);
      const contextStart = Math.max(0, sentence.start - 350);
      const contextEnd = Math.min(outputText.length, sentence.end + 350);
      try {
        const res = await paraphraseSentenceAlternatives(
          {
            sentence: sentence.text,
            surroundingContext: outputText.slice(contextStart, contextEnd),
            tone,
            dialect,
            preserveCitations,
          },
          controller.signal,
        );
        setAlternatives(res.alternatives);
      } catch (err) {
        if (controller.signal.aborted) return;
        setAlternativesError(
          err instanceof Error ? err.message : "Could not load alternative phrasings.",
        );
      } finally {
        setLoadingAlternatives(false);
      }
    },
    [canRunAi, navigate, activeSentenceIndex, outputText, tone, dialect, preserveCitations],
  );

  const handleAutoRewriteHotspots = useCallback(async () => {
    if (!canRunAi) {
      navigate("/signup?redirect=%2Fparaphraser");
      return;
    }
    const hotspots = (liveAfterDiagnostics?.hotspotSentences ?? [])
      .slice()
      .sort((a, b) => b.riskScore - a.riskScore)
      .slice(0, 4);
    if (hotspots.length === 0 || rewritingHotspots) return;

    altAbortRef.current?.abort();
    const controller = new AbortController();
    altAbortRef.current = controller;
    setRewritingHotspots(true);
    setActiveSentenceIndex(null);

    let working = outputText;
    let updatedCount = 0;
    try {
      const ordered = hotspots.slice().sort((a, b) => b.sentenceIndex - a.sentenceIndex);
      const baseViolations = preserveCitations
        ? (() => {
            const a = auditPreservedTokens(inputText.trim(), working);
            return (
              a.missingCitations.length +
              a.missingNumbers.length +
              (a.addedNumbers?.length ?? 0) +
              (a.missingQuotes?.length ?? 0) +
              (a.missingDates?.length ?? 0) +
              (a.missingEntities?.length ?? 0)
            );
          })()
        : 0;

      for (const h of ordered) {
        if (controller.signal.aborted) break;
        const sents = splitSentencesForParaphraser(working);
        const span = sents[h.sentenceIndex];
        if (!span) continue;
        const ctxStart = Math.max(0, span.start - 350);
        const ctxEnd = Math.min(working.length, span.end + 350);
        const res = await paraphraseSentenceAlternatives(
          {
            sentence: span.text,
            surroundingContext: working.slice(ctxStart, ctxEnd),
            tone,
            dialect,
            preserveCitations,
          },
          controller.signal,
        );
        for (const candidate of res.alternatives) {
          const nextDraft = working.slice(0, span.start) + candidate + working.slice(span.end);
          if (preserveCitations) {
            const nextAudit = auditPreservedTokens(inputText.trim(), nextDraft);
            const nextViolations =
              nextAudit.missingCitations.length +
              nextAudit.missingNumbers.length +
              (nextAudit.addedNumbers?.length ?? 0) +
              (nextAudit.missingQuotes?.length ?? 0) +
              (nextAudit.missingDates?.length ?? 0) +
              (nextAudit.missingEntities?.length ?? 0);
            if (nextViolations > baseViolations) continue;
          }
          const curRisk = analyzeProseSignals(working).syntheticRiskScore ?? 50;
          const nextRisk = analyzeProseSignals(nextDraft).syntheticRiskScore ?? 50;
          if (nextRisk <= curRisk) {
            working = nextDraft;
            updatedCount++;
            break;
          }
        }
      }
      if (updatedCount > 0) {
        setOutputText(working);
        showAppToast(
          `Rebuilt ${updatedCount} flagged hotspot ${updatedCount === 1 ? "sentence" : "sentences"}.`,
          "success",
          2400,
        );
      } else {
        showAppToast("Hotspot sentences could not be improved further automatically.", "info", 2200);
      }
    } catch {
      if (!controller.signal.aborted) {
        showAppToast("Could not finish rewriting hotspot sentences.", "warning");
      }
    } finally {
      setRewritingHotspots(false);
    }
  }, [
    canRunAi,
    navigate,
    liveAfterDiagnostics,
    rewritingHotspots,
    outputText,
    preserveCitations,
    inputText,
    tone,
    dialect,
  ]);

  const handleApplyAlternative = useCallback(
    (sentence: SentenceSpan, replacement: string) => {
      setOutputText((prev) => prev.slice(0, sentence.start) + replacement + prev.slice(sentence.end));
      setActiveSentenceIndex(null);
      setAlternatives([]);
      showAppToast("Sentence updated.", "success", 1800);
    },
    [],
  );

  const handleCopyOutput = useCallback(async () => {
    const text = outputText.trim();
    if (!text) return;
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
    let msg = ok ? "Copied" : "Copy failed";
    if (msg === lastCopyMessageRef.current) msg += "\u00A0";
    lastCopyMessageRef.current = msg;
    setCopyState(ok ? "copied" : "failed");
    setCopyStatusMessage(msg);
    copyTimerRef.current = window.setTimeout(() => {
      setCopyState("idle");
      setCopyStatusMessage("");
    }, 2200);
  }, [outputText]);

  const handleSendToCitationAudit = useCallback(() => {
    const text = outputText.trim();
    if (!text) return;
    saveResearchHandoff({
      kind: "draft-to-audit",
      sources: [],
      draft: { text, originWorkspace: "paraphraser" },
    });
    navigate("/citation-audit");
  }, [outputText, navigate]);

  const trimmedLength = inputText.trim().length;
  const tooShort = trimmedLength > 0 && trimmedLength < 30;
  const tooLong = trimmedLength > 40_000;

  return (
    <div className="min-h-screen bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] font-sans flex flex-col">
      {/* Header */}
      <header className="@container sticky top-0 z-20 bg-[color:var(--surface-canvas)]/90 backdrop-blur-md border-b border-[color:var(--border-subtle)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate("/projects")}
              className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--surface-raised)] hover:bg-[color:var(--surface-hover)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden @sm:inline">Projects</span>
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1 className="text-sm font-semibold tracking-tight text-[color:var(--text-primary)] truncate">
                  Paraphraser
                </h1>
                <p className="hidden @md:block text-[11px] text-[color:var(--text-muted)] truncate">
                  Diagnostic-guided academic paraphraser · preserves citations &amp; clean Unicode
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canRunAi && (
              <div className="relative">
                <button
                  type="button"
                  onClick={handleOpenProjectMenu}
                  aria-expanded={showProjectMenu}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--surface-raised)] hover:bg-[color:var(--surface-hover)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] transition-colors cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden @sm:inline">Import Draft</span>
                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                </button>
                {showProjectMenu && (
                  <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-[color:var(--surface-raised)] shadow-[var(--shadow-md)] border border-[color:var(--border-subtle)] p-2 z-30">
                    <p className="px-2.5 py-1.5 text-[11px] font-semibold text-[color:var(--text-muted)]">
                      Import manuscript from project
                    </p>
                    {loadingProjects ? (
                      <div className="flex items-center gap-2 px-2.5 py-3 text-xs text-[color:var(--text-muted)]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        <span>Loading projects…</span>
                      </div>
                    ) : projects.length === 0 ? (
                      <p className="px-2.5 py-2 text-xs text-[color:var(--text-muted)]">
                        No saved projects yet.
                      </p>
                    ) : (
                      <div className="max-h-60 overflow-y-auto space-y-0.5">
                        {projects.slice(0, 12).map((p) => (
                          <button
                            key={p.projectId}
                            type="button"
                            onClick={() => void handleImportProject(p.projectId)}
                            className="w-full text-left px-2.5 py-2 rounded-xl text-xs hover:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] truncate cursor-pointer"
                          >
                            {p.title || "Untitled Project"}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {canRunAi ? (
              <button
                type="button"
                onClick={() => navigate(aiAccessLink({ from: "/paraphraser" }))}
                className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--surface-raised)] hover:bg-[color:var(--surface-hover)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] transition-colors cursor-pointer"
              >
                <span>AI Access</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate("/signup?redirect=%2Fparaphraser")}
                className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
              >
                <span>Sign in free</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
        {!canRunAi && (
          <div
            data-testid="paraphraser-guest-banner"
            className="rounded-2xl bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <p className="text-xs text-[color:var(--text-secondary)] leading-relaxed">
              <strong className="font-semibold text-[color:var(--text-primary)]">Free Stylometric Scanner active:</strong>{" "}
              paste any text to inspect burstiness, clichés, and repetitive transitions instantly. Sign in free (100,000 Demo Credits included) to run the multi-pass Paraphraser.
            </p>
            <button
              type="button"
              onClick={() => navigate("/signin?redirect=%2Fparaphraser")}
              className="rounded-full bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer shrink-0"
            >
              Sign in to Paraphrase
            </button>
          </div>
        )}

        {/* Settings Toolbar */}
        <section
          aria-label="Paraphraser settings"
          className="rounded-2xl bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            {/* Tone pills */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
                Tone &amp; Register
              </span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tone">
                {TONE_OPTIONS.map((opt) => {
                  const active = tone === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      title={opt.hint}
                      onClick={() => setTone(opt.value)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? "bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)]"
                          : "bg-[color:var(--surface-subtle)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Strength segmented control */}
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-[color:var(--text-muted)]">
                Intensity
              </span>
              <div
                className="inline-flex rounded-full bg-[color:var(--surface-subtle)] p-0.5"
                role="group"
                aria-label="Paraphrasing intensity"
              >
                {STRENGTH_OPTIONS.map((opt) => {
                  const active = strength === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      title={opt.desc}
                      onClick={() => setStrength(opt.value)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer ${
                        active
                          ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-[var(--shadow-sm)]"
                          : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dialect & Lock toggles */}
            <div className="flex flex-wrap items-center gap-3 pt-1 sm:pt-4">
              <div
                className="inline-flex rounded-full bg-[color:var(--surface-subtle)] p-0.5"
                role="group"
                aria-label="English dialect"
              >
                <button
                  type="button"
                  aria-pressed={dialect === "en-GB"}
                  onClick={() => setDialect("en-GB")}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer ${
                    dialect === "en-GB"
                      ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-[var(--shadow-sm)]"
                      : "text-[color:var(--text-secondary)]"
                  }`}
                >
                  UK
                </button>
                <button
                  type="button"
                  aria-pressed={dialect === "en-US"}
                  onClick={() => setDialect("en-US")}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer ${
                    dialect === "en-US"
                      ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-[var(--shadow-sm)]"
                      : "text-[color:var(--text-secondary)]"
                  }`}
                >
                  US
                </button>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-[color:var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={preserveCitations}
                  onChange={(e) => setPreserveCitations(e.target.checked)}
                  className="rounded border-[color:var(--border-default)] accent-emerald-600"
                />
                <span>Lock citations &amp; figures</span>
              </label>

              <button
                type="button"
                aria-expanded={showStyleSample}
                onClick={() => setShowStyleSample((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Match my voice</span>
                {styleSample.trim().length > 0 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                )}
                {showStyleSample ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {showStyleSample && (
            <div className="pt-3 border-t border-[color:var(--border-subtle)] space-y-1.5">
              <label
                htmlFor="paraphraser-style-sample"
                className="block text-xs font-medium text-[color:var(--text-secondary)]"
              >
                Optional writing sample (1–2 paragraphs you wrote yourself — we match your cadence &amp; phrasing, never its facts)
              </label>
              <textarea
                id="paraphraser-style-sample"
                value={styleSample}
                onChange={(e) => setStyleSample(e.target.value)}
                rows={3}
                maxLength={3000}
                placeholder="Paste a paragraph of your own natural writing here…"
                className="w-full rounded-xl bg-[color:var(--surface-subtle)] px-3.5 py-2.5 text-xs leading-relaxed text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[color:var(--focus-ring)] resize-y"
              />
            </div>
          )}
        </section>

        {/* Optional file dropzone */}
        {showDropzone && (
          <div className="rounded-2xl bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-4">
            <SharedFileDropzone
              accept={["pdf", "docx", "txt", "md"]}
              multiple={false}
              onFiles={(files) => {
                reportParsedFiles(files);
                const merged = files
                  .map((f) => f.text.trim())
                  .filter(Boolean)
                  .join("\n\n");
                if (merged) {
                  setInputText(merged.slice(0, 40_000));
                  setShowDropzone(false);
                }
              }}
              label="Drop a .docx, .pdf, .txt, or .md draft to load into the Paraphraser"
            />
          </div>
        )}

        {/* Dual-Pane Studio */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* LEFT PANE: Original Input */}
          <section
            aria-label="Original draft"
            className="rounded-2xl bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] flex flex-col min-h-[26rem]"
          >
            <div className="px-4 py-3 border-b border-[color:var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="paraphraser-input"
                  className="text-xs font-semibold text-[color:var(--text-primary)]"
                >
                  Original Draft
                </label>
                {liveInputDiagnostics.wordCount > 0 && (
                  <span className="text-[11px] text-[color:var(--text-muted)] tabular-nums">
                    {liveInputDiagnostics.wordCount} words · {liveInputDiagnostics.sentenceCount} sentences
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowDropzone((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-full bg-[color:var(--surface-subtle)] hover:bg-[color:var(--surface-hover)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--text-secondary)] cursor-pointer"
                >
                  <FileUp className="w-3 h-3" aria-hidden="true" />
                  <span>Upload</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInputText(SAMPLE_AI_DRAFT);
                    setError(null);
                  }}
                  className="rounded-full bg-[color:var(--surface-subtle)] hover:bg-[color:var(--surface-hover)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--text-secondary)] cursor-pointer"
                >
                  Try Sample
                </button>
                {inputText.trim().length > 0 && (
                  <button
                    type="button"
                    aria-pressed={inspectInputTells}
                    onClick={() => setInspectInputTells((v) => !v)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                      inspectInputTells
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                        : "bg-[color:var(--surface-subtle)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]"
                    }`}
                  >
                    {inspectInputTells ? "Edit Text" : `Clichés (${liveInputDiagnostics.clicheCount})`}
                  </button>
                )}
                {inputText.length > 0 && (
                  <button
                    type="button"
                    aria-label="Clear original draft"
                    onClick={() => {
                      setInputText("");
                      setOutputText("");
                      setResponse(null);
                      setError(null);
                      setInspectInputTells(false);
                    }}
                    className="p-1.5 rounded-full text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 p-4 flex flex-col">
              {inspectInputTells && highlightedInputNodes ? (
                <div
                  data-testid="paraphraser-tells-view"
                  className="flex-1 min-h-[18rem] text-sm leading-7 whitespace-pre-wrap text-[color:var(--text-primary)] overflow-y-auto"
                >
                  {highlightedInputNodes.map((node) =>
                    node.kind === "plain" ? (
                      <span key={node.key}>{node.text}</span>
                    ) : (
                      <mark
                        key={node.key}
                        title={
                          node.category === "transition"
                            ? "Mechanical AI transition"
                            : node.category === "filler"
                              ? "Stock AI filler phrase"
                              : "Overused AI cliché"
                        }
                        className="rounded px-1 py-0.5 bg-amber-500/20 text-[color:var(--text-primary)] underline decoration-amber-500/70 decoration-wavy"
                      >
                        {node.text}
                      </mark>
                    ),
                  )}
                </div>
              ) : (
                <textarea
                  id="paraphraser-input"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="Paste an essay draft or paper section to paraphrase… Citations like (Smith, 2024) and statistics stay locked."
                  className="flex-1 min-h-[18rem] w-full bg-transparent text-sm leading-7 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none resize-none"
                />
              )}

              {/* Live input diagnostics bar */}
              {liveInputDiagnostics.wordCount > 0 && (
                <div className="mt-3 pt-3 border-t border-[color:var(--border-subtle)] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[color:var(--text-muted)] tabular-nums">
                  <span>
                    Synthetic risk:{" "}
                    <strong
                      className={`font-semibold ${
                        (liveInputDiagnostics.syntheticRiskScore ?? 0) <= 24
                          ? "text-emerald-700 dark:text-emerald-400"
                          : (liveInputDiagnostics.syntheticRiskScore ?? 0) <= 45
                            ? "text-[color:var(--text-secondary)]"
                            : "text-amber-700 dark:text-amber-400"
                      }`}
                    >
                      {liveInputDiagnostics.syntheticRiskScore ?? 0}/100
                    </strong>
                  </span>
                  <span>
                    Burstiness:{" "}
                    <strong className="font-semibold text-[color:var(--text-secondary)]">
                      {liveInputDiagnostics.burstinessScore.toFixed(2)}
                    </strong>
                  </span>
                  <span>
                    Clichés &amp; tells:{" "}
                    <strong
                      className={`font-semibold ${
                        liveInputDiagnostics.clicheCount > 0
                          ? "text-amber-700 dark:text-amber-400"
                          : "text-emerald-700 dark:text-emerald-400"
                      }`}
                    >
                      {liveInputDiagnostics.clicheCount}
                    </strong>
                  </span>
                  {liveInputDiagnostics.citations.length > 0 && (
                    <span>
                      Locked citations:{" "}
                      <strong className="font-semibold text-[color:var(--text-secondary)]">
                        {liveInputDiagnostics.citations.length}
                      </strong>
                    </span>
                  )}
                  <span className="ml-auto">
                    {trimmedLength.toLocaleString()} / 40,000 chars
                  </span>
                </div>
              )}
            </div>

            {/* Action footer */}
            <div className="px-4 py-3 border-t border-[color:var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-[color:var(--text-muted)]">
                {tooShort && <span className="text-amber-700 dark:text-amber-400">Enter at least 30 characters.</span>}
                {tooLong && <span className="text-danger">Over 40,000 characters — split into sections.</span>}
                {!tooShort && !tooLong && (
                  <span>
                    {strength === "deep"
                      ? "Runs Pass 1 restructuring + Pass 2 adversarial polish"
                      : "Targets clichés, cadence uniformity, and robotic transitions"}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {running ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--surface-subtle)] hover:bg-[color:var(--surface-hover)] px-4 py-2 text-xs font-semibold text-[color:var(--text-primary)] cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={trimmedLength < 30 || tooLong}
                    onClick={() => void runParaphraser()}
                    className="inline-flex items-center gap-2 rounded-full bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] px-5 py-2 text-xs font-semibold hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed transition-opacity cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{canRunAi ? "Paraphrase Text" : "Sign in to Paraphrase"}</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* RIGHT PANE: Paraphrased Output */}
          <section
            aria-label="Paraphrased output"
            className="rounded-2xl bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] flex flex-col min-h-[26rem]"
          >
            <div className="px-4 py-3 border-b border-[color:var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-xs font-semibold text-[color:var(--text-primary)]">
                  Paraphrased Output
                </h2>
                {liveAfterDiagnostics && (
                  <span className="text-[11px] text-[color:var(--text-muted)] tabular-nums">
                    {liveAfterDiagnostics.wordCount} words
                  </span>
                )}
              </div>

              {outputText && (
                <div
                  className="inline-flex rounded-full bg-[color:var(--surface-subtle)] p-0.5"
                  role="tablist"
                  aria-label="Output view mode"
                >
                  {(
                    [
                      { id: "clean", label: "Clean" },
                      { id: "sentences", label: "Sentences" },
                      { id: "diff", label: "Diff" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={outputView === tab.id}
                      onClick={() => setOutputView(tab.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${
                        outputView === tab.id
                          ? "bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] shadow-[var(--shadow-sm)]"
                          : "text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex-1 p-4 flex flex-col">
              {error && (
                <div
                  role="alert"
                  className="mb-3 rounded-xl bg-[color:var(--state-warning-subtle)] px-3.5 py-2.5 text-xs text-[color:var(--text-primary)]"
                >
                  {error}
                </div>
              )}

              {running ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-12">
                  <Loader2 className="w-6 h-6 animate-spin text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <div className="space-y-1 max-w-xs">
                    <p className="text-sm font-medium text-[color:var(--text-primary)]">
                      {strength === "deep"
                        ? "Running 2-pass structural paraphrase…"
                        : "Rebuilding sentence rhythm and phrasing…"}
                    </p>
                    <p className="text-xs text-[color:var(--text-muted)]">
                      Eliminating clichés while keeping your citations and facts intact.
                    </p>
                  </div>
                </div>
              ) : !outputText ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 py-12 px-4">
                  <div className="w-10 h-10 rounded-2xl bg-[color:var(--surface-subtle)] flex items-center justify-center text-[color:var(--text-muted)]">
                    <Wand2 className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <p className="text-sm font-medium text-[color:var(--text-primary)]">
                    Your paraphrased prose appears here
                  </p>
                  <p className="text-xs text-[color:var(--text-muted)] max-w-sm leading-relaxed">
                    Uses syntactic restructuring, burstiness calibration, and cliché removal — with clean Unicode and locked citations.
                  </p>
                </div>
              ) : outputView === "clean" ? (
                <textarea
                  aria-label="Paraphrased output text"
                  value={outputText}
                  onChange={(e) => setOutputText(e.target.value)}
                  className="flex-1 min-h-[18rem] w-full bg-transparent text-sm leading-7 text-[color:var(--text-primary)] focus:outline-none resize-none"
                />
              ) : outputView === "diff" ? (
                <div
                  data-testid="paraphraser-diff-view"
                  className="flex-1 min-h-[18rem] text-sm leading-7 whitespace-pre-wrap overflow-y-auto"
                >
                  {diffSegments.map((seg, idx) =>
                    seg.kind === "equal" ? (
                      <span key={idx}>{seg.text}</span>
                    ) : seg.kind === "removed" ? (
                      <del
                        key={idx}
                        className="bg-danger/10 text-danger line-through rounded px-0.5"
                      >
                        {seg.text}
                      </del>
                    ) : (
                      <ins
                        key={idx}
                        className="bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 no-underline rounded px-0.5"
                      >
                        {seg.text}
                      </ins>
                    ),
                  )}
                </div>
              ) : (
                <div className="flex-1 min-h-[18rem] space-y-3 overflow-y-auto">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-[color:var(--text-muted)]">
                      Click any sentence to generate 3 distinct rewrites and swap in one click.
                    </p>
                    {hotspotBySentenceIndex.size > 0 && (
                      <button
                        type="button"
                        disabled={rewritingHotspots}
                        onClick={() => void handleAutoRewriteHotspots()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 px-3 py-1 text-[11px] font-semibold disabled:opacity-50 cursor-pointer transition-colors"
                      >
                        {rewritingHotspots ? (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <Sparkles className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>
                          {rewritingHotspots
                            ? "Rewriting hotspots…"
                            : `Rewrite Hotspots (${hotspotBySentenceIndex.size})`}
                        </span>
                      </button>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {outputSentences.map((sent) => {
                      const isSelected = activeSentenceIndex === sent.index;
                      const hotspot = hotspotBySentenceIndex.get(sent.index);
                      return (
                        <div key={`${sent.index}-${sent.start}`} className="space-y-2">
                          <button
                            type="button"
                            onClick={() => void handleSelectSentence(sent)}
                            className={`w-full text-left rounded-xl px-3 py-2 text-sm leading-6 transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-emerald-500/10 ring-1 ring-emerald-500/40 text-[color:var(--text-primary)]"
                                : hotspot
                                  ? "bg-amber-500/10 ring-1 ring-amber-500/30 hover:bg-amber-500/15 text-[color:var(--text-primary)]"
                                  : "hover:bg-[color:var(--surface-subtle)] text-[color:var(--text-primary)]"
                            }`}
                          >
                            <span>{sent.text}</span>
                            <span className="ml-2 text-[10px] text-[color:var(--text-muted)] tabular-nums">
                              ({sent.wordCount}w)
                            </span>
                            {hotspot && (
                              <span className="ml-2 inline-flex items-center rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-300 px-2 py-0.5 text-[10px] font-medium">
                                {hotspot.reasons[0]}
                              </span>
                            )}
                          </button>

                          {isSelected && (
                            <div className="ml-3 rounded-xl bg-[color:var(--surface-subtle)] p-3 space-y-2">
                              {loadingAlternatives ? (
                                <div className="flex items-center gap-2 text-xs text-[color:var(--text-muted)]">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                  <span>Drafting 3 alternative phrasings…</span>
                                </div>
                              ) : alternativesError ? (
                                <p className="text-xs text-amber-700 dark:text-amber-400">
                                  {alternativesError}
                                </p>
                              ) : alternatives.length === 0 ? (
                                <p className="text-xs text-[color:var(--text-muted)]">
                                  No alternatives returned. Click the sentence again to retry.
                                </p>
                              ) : (
                                <>
                                  <p className="text-[11px] font-semibold text-[color:var(--text-secondary)]">
                                    Pick a replacement phrasing:
                                  </p>
                                  {alternatives.map((alt, i) => (
                                    <button
                                      key={i}
                                      type="button"
                                      onClick={() => handleApplyAlternative(sent, alt)}
                                      className="w-full text-left rounded-lg bg-[color:var(--surface-raised)] hover:bg-[color:var(--surface-hover)] p-2.5 text-xs leading-5 text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] transition-colors cursor-pointer"
                                    >
                                      {alt}
                                    </button>
                                  ))}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Output actions footer */}
            {outputText && (
              <div className="px-4 py-3 border-t border-[color:var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Accessible Copy button with adjacent role="status" live region */}
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyOutput()}
                      className="inline-flex items-center gap-1.5 min-h-[28px] rounded-full bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] px-3.5 py-1.5 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      {copyState === "copied" ? (
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>Copy</span>
                    </button>
                    <span
                      role="status"
                      className={`text-[11px] font-medium transition-opacity duration-150 ${
                        copyStatusMessage ? "opacity-100" : "opacity-0"
                      } ${
                        copyState === "failed"
                          ? "text-danger"
                          : "text-emerald-700 dark:text-emerald-400"
                      }`}
                    >
                      {copyStatusMessage}
                    </span>
                  </span>

                  <button
                    type="button"
                    onClick={() => downloadPlainText("paraphrased-draft.txt", outputText)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--surface-subtle)] hover:bg-[color:var(--surface-hover)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Download</span>
                  </button>

                  <button
                    type="button"
                    disabled={running}
                    onClick={handleRefineOutputAgain}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--surface-subtle)] hover:bg-[color:var(--surface-hover)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Refine Again</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleSendToCitationAudit}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--surface-subtle)] hover:bg-[color:var(--surface-hover)] px-3 py-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Send to Citation Audit</span>
                </button>
              </div>
            )}
          </section>
        </div>

        {/* Measured Before/After Stylometric Comparison */}
        {response && liveAfterDiagnostics && liveCitationIntegrity && (
          <ParaphraserMetricsBar
            before={response.before}
            after={liveAfterDiagnostics}
            citationIntegrity={liveCitationIntegrity}
            passesUsed={response.passesUsed}
            model={response.model}
          />
        )}
      </main>
    </div>
  );
}
