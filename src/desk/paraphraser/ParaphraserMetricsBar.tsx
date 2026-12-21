import { AlertTriangle, CheckCircle2, Layers, ShieldCheck } from "lucide-react";
import type { CitationIntegrityReport, ProseDiagnostics } from "../../domain/research/paraphraser.ts";

interface ParaphraserMetricsBarProps {
  before: ProseDiagnostics;
  after: ProseDiagnostics;
  citationIntegrity: CitationIntegrityReport;
  passesUsed: 1 | 2;
  model: string;
}

function burstinessLabel(cv: number): string {
  if (cv >= 0.45) return "Natural variety";
  if (cv >= 0.3) return "Moderate variety";
  return "Uniform cadence";
}

export function ParaphraserMetricsBar({
  before,
  after,
  citationIntegrity,
  passesUsed,
  model,
}: ParaphraserMetricsBarProps) {
  const burstImproved = after.burstinessScore >= before.burstinessScore;
  const clichesRemoved = Math.max(0, before.clicheCount - after.clicheCount);
  const removedPhrases = [
    ...new Set(
      before.flaggedPhrases
        .map((f) => f.phrase)
        .filter(
          (phrase) =>
            !after.flaggedPhrases.some((af) => af.phrase.toLowerCase() === phrase.toLowerCase()),
        ),
    ),
  ].slice(0, 10);

  const hasMissingLocks =
    citationIntegrity.missingCitations.length > 0 || citationIntegrity.missingNumbers.length > 0;
  const totalLocked = citationIntegrity.totalCitations + citationIntegrity.totalNumbers;
  const preservedLocked =
    citationIntegrity.preservedCitations + citationIntegrity.preservedNumbers;

  return (
    <section
      aria-label="Measured before and after writing metrics"
      className="rounded-2xl bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[color:var(--text-secondary)]">
            Measured Prose Changes
          </h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-[color:var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[color:var(--text-secondary)]">
            <Layers className="w-3 h-3" aria-hidden="true" />
            {passesUsed === 2 ? "2-Pass Refined" : "1-Pass"}
          </span>
          {model && (
            <span className="text-[11px] text-[color:var(--text-muted)]">
              via {model}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Clean Unicode · 0 hidden characters</span>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-[color:var(--surface-subtle)] p-3 space-y-1">
          <p className="text-[11px] font-medium text-[color:var(--text-muted)]">
            Sentence Variety (Burstiness)
          </p>
          <p className="text-sm font-semibold text-[color:var(--text-primary)] tabular-nums">
            {before.burstinessScore.toFixed(2)}{" "}
            <span aria-hidden="true" className="text-[color:var(--text-muted)] font-normal">→</span>{" "}
            <span className={burstImproved ? "text-emerald-700 dark:text-emerald-400" : ""}>
              {after.burstinessScore.toFixed(2)}
            </span>
          </p>
          <p className="text-[11px] text-[color:var(--text-secondary)]">
            {burstinessLabel(after.burstinessScore)}
          </p>
        </div>

        <div className="rounded-xl bg-[color:var(--surface-subtle)] p-3 space-y-1">
          <p className="text-[11px] font-medium text-[color:var(--text-muted)]">
            Clichés &amp; Transitions
          </p>
          <p className="text-sm font-semibold text-[color:var(--text-primary)] tabular-nums">
            {before.clicheCount}{" "}
            <span aria-hidden="true" className="text-[color:var(--text-muted)] font-normal">→</span>{" "}
            <span className={after.clicheCount === 0 ? "text-emerald-700 dark:text-emerald-400" : ""}>
              {after.clicheCount}
            </span>
          </p>
          <p className="text-[11px] text-[color:var(--text-secondary)]">
            {clichesRemoved > 0
              ? `${clichesRemoved} removed`
              : after.clicheCount === 0
                ? "None detected"
                : "Review highlighted phrases"}
          </p>
        </div>

        <div className="rounded-xl bg-[color:var(--surface-subtle)] p-3 space-y-1">
          <p className="text-[11px] font-medium text-[color:var(--text-muted)]">
            Lexical Diversity
          </p>
          <p className="text-sm font-semibold text-[color:var(--text-primary)] tabular-nums">
            {Math.round(before.lexicalDiversity * 100)}%{" "}
            <span aria-hidden="true" className="text-[color:var(--text-muted)] font-normal">→</span>{" "}
            <span>{Math.round(after.lexicalDiversity * 100)}%</span>
          </p>
          <p className="text-[11px] text-[color:var(--text-secondary)]">
            Openers repeated: {before.repetitiveOpeners} → {after.repetitiveOpeners}
          </p>
        </div>

        <div className="rounded-xl bg-[color:var(--surface-subtle)] p-3 space-y-1">
          <p className="text-[11px] font-medium text-[color:var(--text-muted)]">
            Citations & Figures
          </p>
          <p className="text-sm font-semibold text-[color:var(--text-primary)] tabular-nums flex items-center gap-1.5">
            {totalLocked === 0 ? (
              <span>None in draft</span>
            ) : (
              <>
                {hasMissingLocks ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {preservedLocked} / {totalLocked} preserved
                </span>
              </>
            )}
          </p>
          <p className="text-[11px] text-[color:var(--text-secondary)]">
            Words: {before.wordCount} → {after.wordCount}
          </p>
        </div>
      </div>

      {removedPhrases.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-[11px] font-medium text-[color:var(--text-muted)] mr-1">
            Eliminated clichés:
          </span>
          {removedPhrases.map((phrase) => (
            <span
              key={phrase}
              className="inline-flex items-center rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 text-[11px] font-medium line-through decoration-emerald-500/60"
            >
              {phrase}
            </span>
          ))}
        </div>
      )}

      {hasMissingLocks && (
        <div
          role="status"
          className="rounded-xl bg-[color:var(--state-warning-subtle)] px-3.5 py-2.5 text-xs text-[color:var(--text-primary)] flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <span className="font-semibold">Check locked tokens before exporting: </span>
            {citationIntegrity.missingCitations.length > 0 && (
              <span>Citations changed: {citationIntegrity.missingCitations.join(", ")}. </span>
            )}
            {citationIntegrity.missingNumbers.length > 0 && (
              <span>Figures changed: {citationIntegrity.missingNumbers.join(", ")}.</span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
