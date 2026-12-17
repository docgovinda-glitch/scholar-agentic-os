import type { ReactNode } from "react";
import { BarChart3, FileText, Library, Microscope, Puzzle, Scale } from "lucide-react";
import { useState, useEffect, useMemo } from "react";
import type {
  RefereeRole,
  RefereeCritique,
  RebuttalMatrixItem,
} from "./types";
import { useResearchWorkspace } from "./ResearchContext";
import {
  simulateFiveRefereeReview,
  generateProjectRebuttalMatrix,
} from "../api";
import { normalizeUnicodeNFC } from "../../document_intelligence/index";
import { safeParseAnswerField } from "../../shared/projectStateSchema";
import RevisionRoundPanel from "../journal/RevisionRoundPanel";
import type { RevisionRound } from "../../domain/journal/revision";
import { manuscriptAnswerPatch, readManuscriptMarkdown } from "../../domain/journal/manuscriptText";
import { spellingVariant } from "../../domain/journal/blueprintFunnel";

export const REFEREE_PERSONAS: Array<{
  role: RefereeRole;
  title: string;
  lens: string;
  avatarIcon: ReactNode;
  description: string;
}> = [
  {
    role: "Methodologist",
    title: "Prof. H. Vance (Methodologist)",
    lens: "Methodological Rigor & Experimental Design",
    avatarIcon: <Microscope className="w-4 h-4 shrink-0" aria-hidden="true" />,
    description: "Evaluates controls, boundary conditions, algorithmic complexity, and procedural threats to validity.",
  },
  {
    role: "Domain Specialist",
    title: "Dr. A. Thorne (Domain Specialist)",
    lens: "Domain Alignment & Literature Grounding",
    avatarIcon: <Library className="w-4 h-4 shrink-0" aria-hidden="true" />,
    description: "Evaluates theoretical novelty, state of the art comparison, and landmark citations.",
  },
  {
    role: "Biostatistician",
    title: "Dr. S. Chen (Biostatistician / Quantitative Analyst)",
    lens: "Quantitative Rigor & Telemetry Calibration",
    avatarIcon: <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />,
    description: "Audits statistical power, confidence intervals, sample sizes, and variance distributions.",
  },
  {
    role: "Synthesizer",
    title: "Prof. E. Sterling (Theoretical Synthesizer)",
    lens: "Cross-Source Synthesis & Validity Threats",
    avatarIcon: <Puzzle className="w-4 h-4 shrink-0" aria-hidden="true" />,
    description: "Evaluates argument coherence, contradictory evidence resolution, and claim-evidence linkage.",
  },
  {
    role: "Formal Editor",
    title: "Dr. M. Pemberton (Journal Managing Editor)",
    lens: "Scholarly Voice, Orthography & Standards Compliance",
    avatarIcon: <Scale className="w-4 h-4 shrink-0" aria-hidden="true" />,
    // Completed with the project's own spelling convention (personaDescription).
    description: "Checks terminology precision and 2026 ICMJE/COPE declarations.",
  },
];

/** The card text for a referee; the Formal Editor names the project's spelling setting. */
export function personaDescription(p: (typeof REFEREE_PERSONAS)[number], orthography: unknown): string {
  if (p.role !== "Formal Editor") return p.description;
  const spelling = spellingVariant(orthography) === "us" ? "US English spelling" : "British English orthography";
  return `Checks ${spelling}, terminology precision, and 2026 ICMJE/COPE declarations.`;
}

/**
 * A saved critique may use the older server spelling (`refereeRole`,
 * `critiqueLens`, `critique`, `recommendation`); both are read so projects
 * saved before the shapes aligned still show their referee cards.
 */
export function normalizeRefereeCritique(raw: unknown): RefereeCritique | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const referee = c.referee ?? c.refereeRole;
  const feedback = c.feedback ?? c.critique;
  const revisionDirective = c.revisionDirective ?? c.recommendation;
  if (typeof referee !== "string" || typeof feedback !== "string" || typeof revisionDirective !== "string") return null;
  const severity = c.severity;
  return {
    id: typeof c.id === "string" && c.id ? c.id : `crit-${referee}`,
    referee: referee as RefereeRole,
    lens: typeof c.lens === "string" ? c.lens : typeof c.critiqueLens === "string" ? c.critiqueLens : "",
    section: typeof c.section === "string" ? c.section : "",
    severity:
      severity === "Critical" || severity === "Major" || severity === "Moderate" || severity === "Minor"
        ? severity
        : "Moderate",
    feedback,
    revisionDirective,
  };
}

const severityBadgeClass = (severity: string) =>
  severity === "Critical" || severity === "Major"
    ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30"
    : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30";

export default function RefereeRebuttalMode() {
  const { project, projectId, setProject, setMode, saveProjectAnswers } = useResearchWorkspace();
  const effectiveProjectId = project?.projectId || projectId;
  const answers = useMemo(() => project?.answers || {}, [project?.answers]);

  const workingTitle = answers["working_title"] || answers["title"] || "Grounded Manuscript";
  const manuscriptText = readManuscriptMarkdown(answers);

  // State: Critiques from the 5 Referees
  const [critiques, setCritiques] = useState<RefereeCritique[]>(() => {
    try {
      const raw = answers["peer_review_critiques"];
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map(normalizeRefereeCritique).filter((c): c is RefereeCritique => c !== null);
        }
      }
    } catch {}
    return [];
  });

  // State: Rebuttal Matrix Items
  const [rebuttalMatrix, setRebuttalMatrix] = useState<RebuttalMatrixItem[]>(() => {
    try {
      const raw = answers["rebuttal_matrix"];
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  });

  // State: Applied Patches Set
  const [appliedPatchIds, setAppliedPatchIds] = useState<Set<string>>(() => {
    try {
      const raw = answers["applied_patch_ids"];
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return new Set(parsed);
      }
    } catch {}
    return new Set();
  });

  // State: Running Simulation
  const [isSimulatingReview, setIsSimulatingReview] = useState(false);
  const [simulationError, setSimulationError] = useState<string | null>(null);

  // Filter state for critique lens
  const [selectedRefereeRole, setSelectedRefereeRole] = useState<string>("all");
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [copiedLetter, setCopiedLetter] = useState(false);

  // Sync state if project changes remotely
  useEffect(() => {
    if (answers["peer_review_critiques"] && critiques.length === 0) {
      const parsed = safeParseAnswerField<unknown[]>(answers["peer_review_critiques"], []);
      const normalized = Array.isArray(parsed)
        ? parsed.map(normalizeRefereeCritique).filter((c): c is RefereeCritique => c !== null)
        : [];
      if (normalized.length > 0) setCritiques(normalized);
    }
    if (answers["rebuttal_matrix"] && rebuttalMatrix.length === 0) {
      const parsed = safeParseAnswerField<RebuttalMatrixItem[]>(answers["rebuttal_matrix"], []);
      if (Array.isArray(parsed) && parsed.length > 0) setRebuttalMatrix(parsed);
    }
    if (answers["applied_patch_ids"] && appliedPatchIds.size === 0) {
      const parsed = safeParseAnswerField<string[]>(answers["applied_patch_ids"], []);
      if (Array.isArray(parsed) && parsed.length > 0) setAppliedPatchIds(new Set(parsed));
    }
  }, [answers, critiques.length, rebuttalMatrix.length, appliedPatchIds.size]);

  // Run 5-Referee Simulation
  const handleSimulateReview = async () => {
    if (!effectiveProjectId) return;
    setIsSimulatingReview(true);
    setSimulationError(null);

    try {
      const res = await simulateFiveRefereeReview(effectiveProjectId);
      if (res.data && Array.isArray(res.data) && res.data.length > 0) {
        setCritiques(res.data);

        // Generate matching rebuttal matrix
        const matrixRes = await generateProjectRebuttalMatrix(effectiveProjectId, res.data);
        if (matrixRes.matrix && Array.isArray(matrixRes.matrix)) {
          setRebuttalMatrix(matrixRes.matrix);

          const nextAnswers = {
            ...answers,
            peer_review_critiques: JSON.stringify(res.data),
            rebuttal_matrix: JSON.stringify(matrixRes.matrix),
          };
          const saved = await saveProjectAnswers(effectiveProjectId, nextAnswers);
          setProject(saved);
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSimulationError(msg);
    } finally {
      setIsSimulatingReview(false);
    }
  };

  // Accept & Apply Surgical Patch directly to manuscript
  const handleAcceptAndApplyPatch = async (item: RebuttalMatrixItem) => {
    if (!effectiveProjectId || !item.diff?.find || !item.diff?.replace) return;

    const findStr = item.diff.find;
    const replaceStr = item.diff.replace;

    let updatedManuscript = manuscriptText;
    if (updatedManuscript.includes(findStr)) {
      updatedManuscript = updatedManuscript.replace(findStr, replaceStr);
    } else {
      // If exact string not found, append surgical revision note
      updatedManuscript += `\n\n<!-- Surgical Revision (§ ${item.section}): ${replaceStr} -->\n`;
    }

    updatedManuscript = normalizeUnicodeNFC(updatedManuscript);

    // Update rebuttal item status
    const updatedMatrix = rebuttalMatrix.map((m) =>
      m.id === item.id ? { ...m, status: "Accepted & Revised" as const } : m
    );
    setRebuttalMatrix(updatedMatrix);

    const nextApplied = new Set(appliedPatchIds);
    nextApplied.add(item.id);
    setAppliedPatchIds(nextApplied);

    try {
      const nextAnswers = {
        ...answers,
        ...manuscriptAnswerPatch(updatedManuscript, answers),
        rebuttal_matrix: JSON.stringify(updatedMatrix),
        applied_patch_ids: JSON.stringify(Array.from(nextApplied)),
      };
      const saved = await saveProjectAnswers(effectiveProjectId, nextAnswers);
      setProject(saved);
    } catch (err) {
      console.warn("Failed to apply patch:", err);
    }
  };

  // Update Author Response text
  const handleUpdateAuthorResponse = (itemId: string, newResponse: string) => {
    const updated = rebuttalMatrix.map((m) =>
      m.id === itemId ? { ...m, authorResponse: newResponse } : m
    );
    setRebuttalMatrix(updated);
  };

  // Save edited rebuttal matrix
  const handlePersistRebuttal = async () => {
    if (!effectiveProjectId) return;
    try {
      const nextAnswers = {
        ...answers,
        rebuttal_matrix: JSON.stringify(rebuttalMatrix),
      };
      const saved = await saveProjectAnswers(effectiveProjectId, nextAnswers);
      setProject(saved);
    } catch (err) {}
  };

  // Count resolved critiques
  const resolvedCount = rebuttalMatrix.filter(
    (m) => m.status === "Accepted & Revised" || appliedPatchIds.has(m.id)
  ).length;
  const totalCritiques = rebuttalMatrix.length;
  const resolutionPercentage =
    totalCritiques > 0 ? Math.round((resolvedCount / totalCritiques) * 100) : 0;

  // Filtered matrix items
  const filteredMatrix = useMemo(() => {
    if (selectedRefereeRole === "all") return rebuttalMatrix;
    return rebuttalMatrix.filter((m) => m.referee === selectedRefereeRole);
  }, [rebuttalMatrix, selectedRefereeRole]);

  // Formatted Rebuttal Letter Text for Export
  const formattedRebuttalLetter = useMemo(() => {
    let letter = `# Practice response to the simulated review panel\n\n`;
    letter += `**Manuscript Title:** ${workingTitle}\n`;
    letter += `**Date:** ${new Date().toLocaleDateString()}\n\n`;
    letter += `These are AI-simulated reviewer comments for practice before submission, not reviews from a journal.\n\n---\n\n`;

    rebuttalMatrix.forEach((m, idx) => {
      letter += `### Reviewer Comment ${idx + 1} (${m.referee} — ${m.lens})\n`;
      letter += `**Target Section:** ${m.section}\n`;
      letter += `**Critique:** "${m.critique}"\n\n`;
      letter += `**Author Response:** ${m.authorResponse?.trim() || "_Not yet written._"}\n\n`;
      if (m.diff?.replace) {
        letter += `**Manuscript Revision:**\n> "${m.diff.replace}"\n\n`;
      }
      letter += m.status ? `**Status:** ${m.status}\n\n---\n\n` : `---\n\n`;
    });

    return letter;
  }, [workingTitle, rebuttalMatrix]);

  const handleCopyRebuttalLetter = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(formattedRebuttalLetter);
      setCopiedLetter(true);
      setTimeout(() => setCopiedLetter(false), 2000);
    }
  };

  return (
    <div className="h-full flex flex-col bg-[color:var(--surface-canvas)] overflow-hidden">
      {/* MODE HEADER */}
      <div className="shrink-0 border-b border-[color:var(--border-subtle)] bg-[color:var(--surface-raised)] px-6 py-4 z-10">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="px-2 py-0.5 rounded text-xs font-bold uppercase tracking-wider bg-[color:var(--accent)] text-[color:var(--text-inverse)]">
                Review
              </span>
            </div>
            <h1 className="text-lg font-bold text-[color:var(--text-primary)]">
              Peer Review & Rebuttal
            </h1>
            <p className="text-xs text-[color:var(--text-secondary)] mt-0.5">
              Get critiques from five reviewer perspectives before you submit, answer them point by point, and apply the agreed edits to the manuscript. Reviews from the journal come after.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Rebuttal Letter Export */}
            <button
              type="button"
              disabled={rebuttalMatrix.length === 0}
              title={
                rebuttalMatrix.length === 0
                  ? "Run the 5-referee review first: the rebuttal letter answers its critiques point by point."
                  : undefined
              }
              onClick={() => setExportModalOpen(true)}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[color:var(--surface-sunken)] hover:bg-[color:var(--surface-hover)] border border-[color:var(--border-control)] text-[color:var(--text-primary)] transition-all cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
            >
              <span><FileText className="inline-block w-3.5 h-3.5 mr-1 align-[-2px]" aria-hidden="true" />Rebuttal Letter</span>
            </button>

            {/* Back to Studio */}
            <button
              type="button"
              onClick={() => setMode("studio")}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-[color:var(--surface-sunken)] hover:bg-[color:var(--surface-hover)] border border-[color:var(--border-control)] text-[color:var(--text-primary)] transition-all cursor-pointer"
            >
              ← Studio
            </button>

            {/* Proceed to Delivery */}
            <button
              type="button"
              onClick={() => setMode("audit_export")}
              className="px-4 py-1.5 rounded-xl text-xs font-bold bg-[color:var(--accent)] text-[color:var(--text-inverse)] hover:bg-[color:var(--accent-hover)] transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
            >
              <span>Continue to Delivery</span>
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* WORKBENCH BODY: 2 COLUMN SPLIT */}
      <div className="flex-1 overflow-y-auto">
      <div className="p-6 max-w-7xl mx-auto w-full space-y-8">
        {/* TOP SECTION: 5-REFEREE PANEL SIMULATOR */}
        <section
          aria-labelledby="referee-panel-heading"
          className="bg-[color:var(--surface-canvas)] border border-[color:var(--border-subtle)] rounded-2xl p-6 shadow-xs space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[color:var(--border-subtle)] pb-4">
            <div>
              <h2 id="referee-panel-heading" className="text-sm font-bold text-[color:var(--text-primary)] flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-rose-500" />
                5-Referee Pre-Submission Review
              </h2>
              <p className="text-xs text-[color:var(--text-secondary)] mt-0.5">
                Evaluates internal validity, quantitative power, literature novelty, synthesis coherence, and editorial standards.
              </p>
            </div>

            <button
              type="button"
              disabled={isSimulatingReview}
              onClick={handleSimulateReview}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-[color:var(--accent)] text-[color:var(--text-inverse)] hover:bg-[color:var(--accent-hover)] transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 shrink-0 shadow-sm"
            >
              {isSimulatingReview ? (
                <>
                  <div className="spinner w-3.5 h-3.5" />
                  <span>Reviewing…</span>
                </>
              ) : (
                <>
                  <span>Run 5-referee review</span>
                </>
              )}
            </button>
          </div>

          {simulationError && (
            <p className="text-xs text-rose-500 font-medium">{simulationError}</p>
          )}

          {/* 5 Persona Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-3">
            {REFEREE_PERSONAS.map((p) => {
              const matchedCritique = critiques.find((c) => c.referee === p.role);
              const isSelected = selectedRefereeRole === p.role;

              return (
                <div
                  key={p.role}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedRefereeRole(isSelected ? "all" : p.role)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      setSelectedRefereeRole(isSelected ? "all" : p.role);
                    }
                  }}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
                    isSelected
                      ? "bg-[color:var(--surface-raised)] border-[color:var(--accent)] ring-1 ring-[color:var(--accent)]/40 shadow-xs"
                      : "bg-[color:var(--surface-sunken)]/60 border-[color:var(--border-subtle)] hover:border-[color:var(--border-control)]"
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-lg">{p.avatarIcon}</span>
                      {matchedCritique ? (
                        <span
                          className={`text-xs font-bold px-1.5 py-0.5 rounded uppercase tracking-wider ${severityBadgeClass(matchedCritique.severity)}`}
                        >
                          {matchedCritique.severity}
                        </span>
                      ) : (
                        <span className="text-xs text-[color:var(--text-muted)] font-mono">
                          Ready
                        </span>
                      )}
                    </div>

                    <h4 className="text-xs font-bold text-[color:var(--text-primary)]">
                      {p.role}
                    </h4>
                    <p className="text-xs text-[color:var(--text-secondary)] font-medium">
                      {p.lens}
                    </p>
                  </div>

                  <p className="text-xs leading-snug text-[color:var(--text-muted)] mt-2">
                    {personaDescription(p, answers["orthography"])}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* BOTTOM SECTION: SURGICAL PATCH DIFF & POINT-BY-POINT REBUTTAL MATRIX */}
        <section
          aria-labelledby="rebuttal-matrix-heading"
          className="bg-[color:var(--surface-canvas)] border border-[color:var(--border-subtle)] rounded-2xl p-6 shadow-xs space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[color:var(--border-subtle)] pb-4">
            <div>
              <h2 id="rebuttal-matrix-heading" className="text-sm font-bold text-[color:var(--text-primary)] flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Point-by-Point Responses
              </h2>
              <p className="text-xs text-[color:var(--text-secondary)] mt-0.5">
                Review referee concerns, formulate evidence-grounded author responses, and apply find/replace diffs directly to the manuscript.
              </p>
            </div>

            {/* Resolution Telemetry */}
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono font-bold text-[color:var(--text-secondary)]">
                {resolvedCount} / {totalCritiques} Resolved ({resolutionPercentage}%)
              </span>
              <div className="w-24 h-2 bg-[color:var(--surface-sunken)] rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${resolutionPercentage}%` }}
                />
              </div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex items-center gap-2 text-xs">
            <span className="text-xs font-bold text-[color:var(--text-muted)] uppercase tracking-wider">
              Filter by Reviewer:
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setSelectedRefereeRole("all")}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                  selectedRefereeRole === "all"
                    ? "bg-[color:var(--surface-sunken)] border border-[color:var(--border-control)] text-[color:var(--text-primary)]"
                    : "text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                }`}
              >
                All Personas ({rebuttalMatrix.length})
              </button>
              {REFEREE_PERSONAS.map((p) => (
                <button
                  key={p.role}
                  type="button"
                  onClick={() => setSelectedRefereeRole(p.role)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                    selectedRefereeRole === p.role
                      ? "bg-[color:var(--surface-sunken)] border border-[color:var(--border-control)] text-[color:var(--text-primary)]"
                      : "text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                  }`}
                >
                  {p.role}
                </button>
              ))}
            </div>
          </div>

          {/* Rebuttal Matrix Items List */}
          {filteredMatrix.length === 0 ? (
            <div className="p-12 text-center text-xs text-[color:var(--text-muted)] border border-dashed border-[color:var(--border-control)] rounded-2xl space-y-3">
              <p>No reviews yet. Run the 5-referee review above to get critiques before you submit.</p>
            </div>
          ) : (
            <div className="space-y-6">
              {filteredMatrix.map((item, idx) => {
                const isResolved =
                  item.status === "Accepted & Revised" || appliedPatchIds.has(item.id);

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-5 space-y-4 transition-all ${
                      isResolved
                        ? "bg-emerald-500/[0.02] border-emerald-500/30 shadow-xs"
                        : "bg-[color:var(--surface-canvas)] border-[color:var(--border-subtle)]"
                    }`}
                  >
                    {/* Item Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[color:var(--border-subtle)] pb-3">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-xs font-bold text-[color:var(--accent)]">
                          #{idx + 1}
                        </span>
                        <span className="text-xs font-bold text-[color:var(--text-primary)]">
                          {item.referee}
                        </span>
                        <span className="text-xs font-semibold text-[color:var(--text-muted)]">
                          · {item.lens}
                        </span>
                        <span className="text-xs font-mono text-[color:var(--text-secondary)] bg-[color:var(--surface-sunken)] px-2 py-0.5 rounded border border-[color:var(--border-subtle)]">
                          § {item.section}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded uppercase tracking-wider ${severityBadgeClass(item.severity)}`}
                        >
                          {item.severity}
                        </span>

                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                            isResolved
                              ? "bg-emerald-500/10 text-emerald-800 dark:text-emerald-400 border border-emerald-500/30"
                              : "bg-[color:var(--surface-sunken)] text-[color:var(--text-secondary)] border border-[color:var(--border-control)]"
                          }`}
                        >
                          {isResolved ? "✓ Resolved" : "Pending Revision"}
                        </span>
                      </div>
                    </div>

                    {/* Critique Content */}
                    <div className="p-3.5 rounded-xl bg-[color:var(--surface-sunken)]/60 border border-[color:var(--border-subtle)] space-y-1">
                      <span className="text-xs font-bold text-[color:var(--text-muted)] uppercase tracking-wider block">
                        Referee Critique:
                      </span>
                      <p className="text-xs text-[color:var(--text-primary)] leading-relaxed italic">
                        "{item.critique}"
                      </p>
                    </div>

                    {/* Editable Author Response */}
                    <div className="space-y-1.5">
                      <label
                        htmlFor={`author-response-${item.id}`}
                        className="text-xs font-bold text-[color:var(--text-muted)] uppercase tracking-wider block"
                      >
                        Author Response & Rebuttal Rationale:
                      </label>
                      <textarea
                        id={`author-response-${item.id}`}
                        rows={2}
                        value={item.authorResponse}
                        onChange={(e) => handleUpdateAuthorResponse(item.id, e.target.value)}
                        onBlur={handlePersistRebuttal}
                        className="w-full bg-[color:var(--surface-sunken)] border border-[color:var(--border-control)] rounded-xl p-3 text-xs text-[color:var(--text-primary)] placeholder-[color:var(--text-muted)] focus:border-[color:var(--accent)] focus:ring-1 focus:ring-[color:var(--accent)] outline-none resize-none transition-colors"
                        placeholder="State your evidence-backed author response to this reviewer's comment..."
                      />
                    </div>

                    {/* Surgical Find/Replace Diff Patch */}
                    {item.diff && (
                      <div className="space-y-2 pt-1">
                        <span className="text-xs font-bold text-[color:var(--text-muted)] uppercase tracking-wider block">
                          Proposed Manuscript Surgical Patch:
                        </span>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                          <div className="p-3 rounded-xl bg-rose-500/5 border border-rose-500/20 space-y-1">
                            <span className="text-xs font-bold text-rose-500 uppercase tracking-wider block">
                              Find (Current):
                            </span>
                            <p className="text-[color:var(--text-secondary)] whitespace-pre-wrap">
                              {item.diff.find}
                            </p>
                          </div>

                          <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 space-y-1">
                            <span className="text-xs font-bold text-emerald-500 uppercase tracking-wider block">
                              Replace (Revised):
                            </span>
                            <p className="text-[color:var(--text-primary)] whitespace-pre-wrap font-semibold">
                              {item.diff.replace}
                            </p>
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="flex items-center justify-between pt-2">
                          <span className="text-xs text-[color:var(--text-muted)]">
                            {item.revisionAction}
                          </span>

                          <button
                            type="button"
                            disabled={isResolved}
                            onClick={() => handleAcceptAndApplyPatch(item)}
                            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-xs ${
                              isResolved
                                ? "bg-emerald-600/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 cursor-default"
                                : "bg-emerald-600 hover:bg-emerald-700 text-white"
                            }`}
                          >
                            {isResolved ? "✓ Patch Applied to Manuscript" : "Accept & Apply Patch"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Pre-submission review first; the journal's decision letter comes after submission. */}
        <RevisionRoundPanel
          stored={answers["revision_round"]}
          manuscript={manuscriptText}
          title={workingTitle}
          journal={String(answers["target_journal"] || "").trim() || undefined}
          onSave={async (round: RevisionRound | null) => {
            if (!effectiveProjectId) return;
            const saved = await saveProjectAnswers(effectiveProjectId, { ...(project?.answers || answers), revision_round: round ? JSON.stringify(round) : "" });
            setProject(saved);
          }}
        />
      </div>
      </div>

      {/* EXPORT REBUTTAL LETTER MODAL */}
      {exportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-[color:var(--surface-canvas)] border border-[color:var(--border-subtle)] rounded-2xl max-w-3xl w-full p-6 shadow-2xl space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-[color:var(--border-subtle)] pb-3">
              <div>
                <h3 className="text-sm font-bold text-[color:var(--text-primary)]">
                  Export Point-by-Point Author Rebuttal Letter
                </h3>
                <p className="text-xs text-[color:var(--text-secondary)] mt-0.5">
                  Formatted for formal journal resubmission with peer review comment mapping
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="text-xs font-bold text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto">
              <textarea
                readOnly
                aria-label="Formatted Author Rebuttal Letter"
                value={formattedRebuttalLetter}
                className="w-full h-80 bg-[color:var(--surface-sunken)] border border-[color:var(--border-control)] rounded-xl p-4 text-xs font-mono leading-relaxed text-[color:var(--text-primary)] outline-none resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[color:var(--border-subtle)]">
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-[color:var(--surface-sunken)] hover:bg-[color:var(--surface-hover)] border border-[color:var(--border-control)] text-[color:var(--text-primary)] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleCopyRebuttalLetter}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-[color:var(--accent)] hover:bg-[color:var(--accent-hover)] text-[color:var(--text-inverse)] cursor-pointer shadow-sm flex items-center gap-1.5"
              >
                <span>{copiedLetter ? "✓ Copied to Clipboard!" : "Copy Rebuttal Letter"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
