/**
 * The journal workspace's own controls, shown in the shared studio header:
 * words against the target, verified sources, and the hand-off to Citation
 * Audit & Auto-Cite. (The activity-log and workspace header icons were
 * consolidated — both live elsewhere.)
 */
import { ShieldCheck } from "lucide-react";
export default function JournalHeaderActions({
  actualWords,
  targetWords,
  sourcesCount,
  onAuditCitations,
}: {
  actualWords: number;
  targetWords: number;
  sourcesCount: number;
  onAuditCitations?: () => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      {onAuditCitations && (
        <button
          type="button"
          onClick={onAuditCitations}
          className="hidden xl:inline-flex cursor-pointer items-center whitespace-nowrap gap-1.5 px-2 py-1 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] bg-[color:var(--surface-sunken)] border border-[color:var(--border-subtle)] hover:bg-[color:var(--surface-raised)] transition-colors"
        >
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Audit citations</span>
        </button>
      )}
      <span
        className="hidden 2xl:inline-flex items-center whitespace-nowrap px-2 py-1 rounded-lg text-xs font-mono tabular-nums text-[color:var(--text-secondary)] bg-[color:var(--surface-sunken)] border border-[color:var(--border-subtle)]"
        title="Actual Words / Target Words"
      >
        {actualWords.toLocaleString()} / {targetWords.toLocaleString()} words
      </span>
      <span
        className="hidden 2xl:inline-flex items-center whitespace-nowrap px-2 py-1 rounded-lg text-xs font-mono tabular-nums text-[color:var(--text-secondary)] bg-[color:var(--surface-sunken)] border border-[color:var(--border-subtle)]"
        title="Verified Sources & User Datasets"
      >
        {sourcesCount} sources
      </span>
    </div>
  );
}
